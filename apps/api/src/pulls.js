import { createHash } from "node:crypto";
import { repairProposal } from "./repairs.js";
import { keyFor, requireReport, workflowSummary } from "./validation.js";
import postcss from "postcss";
import { unifiedPatch } from "./bundles.js";
import ts from "typescript";
import { z } from "zod";
import { ApiError, digest, parseRepo } from "@devpilot/core";
import {
  applyEdit,
  normalize,
  supported,
} from "../../../packages/core/src/changes.js";

function check(ok, message, status = 409) {
  if (!ok) throw new ApiError(status, "PULL_CHECK", message);
}
function oid(value) {
  check(/^[a-f0-9]{40}$/.test(value), "Invalid GitHub revision.");
  return value;
}
export function client(token) {
  return async (path, body, method = body ? "POST" : "GET") => {
    try {
      const response = await fetch("https://api.github.com" + path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(18000),
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "User-Agent": "DevPilot-AI",
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok)
        throw new ApiError(
          424,
          "GITHUB_REQUEST",
          "GitHub HTTP " +
            response.status +
            ". " +
            ([401, 403, 404].includes(response.status)
              ? "Check token expiry, repository access, permissions and quota."
              : "Check repository rules and branch status before retrying."),
        );
      return await response.json();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(
        424,
        "GITHUB_UNAVAILABLE",
        "GitHub did not confirm the request. Check history and retry the same proposal.",
      );
    }
  };
}

// Match complete Git file contents, independent of titles and proposal IDs.
export async function duplicatePR(gh, repo, base, branch, head, updates, retrySha) {
  const expected = new Map(updates.map(({path,content}) => [
    path, createHash("sha1").update("blob " + Buffer.byteLength(content) + "\0").update(content).digest("hex")
  ]));
  let inspected = 0;
  for (let page = 1; page <= 5; page++) {
    const rows = await gh("/pulls?state=open&base=" + encodeURIComponent(base) + "&per_page=100&page=" + page);
    check(Array.isArray(rows), "Could not verify existing pull requests. Try again.");
    for (const pr of rows) {
      if (pr.state !== "open" || pr.base?.ref !== base ||
          pr.head?.repo?.full_name?.toLowerCase() !== repo.toLowerCase() ||
          !pr.head.ref?.startsWith("devpilot/")) continue;
      if (pr.head.ref === branch && retrySha && pr.head.sha === retrySha) return null;
      check(++inspected<=25,"Too many open DevPilot branches to compare. Review open pull requests first.");
      check(Number.isSafeInteger(pr.number)&&pr.number>0,"Invalid PR number from GitHub.");
      const files = await gh("/pulls/" + pr.number + "/files?per_page=100");
      check(Array.isArray(files)&&files.length>0,"Could not compare PR #" + pr.number + ". Refresh and retry.");
      if (files.length!==expected.size || new Set(files.map(f=>f.filename)).size!==expected.size ||
        !files.every(f=>f.status==="modified" && expected.has(f.filename) && expected.get(f.filename)===f.sha)) continue;
      // Confirm the comparison is still current before redirecting the user.
      const live=await gh("/pulls/"+pr.number);
      if(live.state==="closed")continue;
      check(live.state==="open" && live.head?.sha===pr.head.sha && live.base?.ref===base &&
        (!live.base.sha || live.base.sha===head), "Pull request changed while comparing. Refresh and retry.");
      return pr.number;
    }
    if(rows.length<100)return null;
  }
  check(false,"Too many pull requests to compare safely. Review them on GitHub.");
}

export function buildChange(file, edit) {
  check(
    supported(file.path, true) &&
      file.path === edit.path &&
      digest(normalize(file.content)) === edit.originalHash,
    "Snapshot does not match the edit.",
  );
  let { before, next } = applyEdit(file.content, edit);
  for (const fix of edit.repairs || []) {
    const applied = applyEdit(next, fix);
    check(
      fix.path === file.path && applied.before === fix.before,
      "Repair source changed.",
    );
    next = applied.next;
  }
  check(
    before === edit.before &&
      !normalize(file.content).includes("\r") &&
      !(file.content.includes("\r\n") && /(^|[^\r])\n/.test(file.content)),
    "Source or line endings changed.",
  );
  const changed = file.content.includes("\r\n")
    ? next.replaceAll("\n", "\r\n")
    : next;
  check(Buffer.byteLength(changed) <= 100000, "File exceeds 100 KB.");
  if (/\.css$/i.test(file.path)) {
    try {
      postcss.parse(changed, { from: undefined });
    } catch (e) {
      throw new ApiError(
        422,
        "SYNTAX",
        "CSS syntax check failed in " +
          file.path +
          " at line " +
          (e.line || 1) +
          ".",
      );
    }
    return changed;
  }
  const parsed = ts.createSourceFile(
    file.path,
    changed,
    ts.ScriptTarget.Latest,
    true,
  );
  const error = parsed.parseDiagnostics[0];
  if (error)
    throw new ApiError(
      422,
      "SYNTAX",
      "Syntax check failed in " +
        file.path +
        " at line " +
        (1 + parsed.getLineAndCharacterOfPosition(error.start || 0).line) +
        ". Request a smaller change.",
    );
  return changed;
}

export function registerPulls(
  api,
  { store, ready, throttle, github, validation, cfg, countProposal },
) {
  const connections = new Map(),
    active = new Set();
  const key = (req) => req.sessionId + ":" + req.params.id;
  const timer = setInterval(() => {
    for (const [k, c] of connections)
      if (c.until <= Date.now()) connections.delete(k);
  }, 60000);
  timer.unref();
  const scope = (req) => ({ ownerId: req.userId, repoId: req.params.id });
  const endpoint = "/repositories/:id/pulls";
  function connected(req) {
    const c = connections.get(key(req));
    return c?.until > Date.now() ? c : null;
  }
  const target = async (req) => {
    const r = await ready(req);
    check(!r.demo && r.branch, "Choose a ready GitHub snapshot.");
    const { owner, name } = parseRepo(r.sourceUrl);
    check(
      owner.toLowerCase() === r.githubOwner.toLowerCase() &&
        name.toLowerCase() === r.githubName.toLowerCase(),
      "Repository identity mismatch.",
    );
    return {
      r,
      repo: owner + "/" + name,
      base: "/repos/" + owner + "/" + name,
    };
  };
  api.get(endpoint, async (req, res) => {
    const { r } = await target(req);
    const linked = await github.identity(req, r);
    const rows = await store.list("proposals", scope(req));
    res.json({
      login: linked?.login || connected(req)?.login || null,
      viaApp: !!linked,
      helperOnline: validation.online(),
      checksEnabled: !cfg.production,
      snapshot: r.commitSha,
      rows: rows
        .map(validation.publicRow)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    });
  });
  api.post(endpoint + "/app", async (req, res) => {
    await throttle("connect:" + req.userId, 20, 3600000);
    const { r, base } = await target(req);
    const login = await github.connect(req, r, base);
    connections.delete(key(req));
    res.json({ login, viaApp: true });
  });
  api.post(endpoint + "/connect", async (req, res) => {
    await throttle("connect:" + req.userId, 20, 3600000);
    const { repo, base } = await target(req);
    const { token } = z
      .object({
        token: z
          .string()
          .regex(
            /^github_pat_[A-Za-z0-9_]{20,300}$/,
            "Use a fine-grained GitHub token.",
          ),
      })
      .parse(req.body);
    const gh = client(token);
    const user = await gh("/user");
    const meta = await gh(base);
    check(
      !meta.private &&
        meta.full_name?.toLowerCase() === repo.toLowerCase() &&
        user.login?.toLowerCase() === meta.owner?.login.toLowerCase() &&
        meta.permissions?.push,
      "Connect the GitHub owner of this public repository with write access.",
      403,
    );
    await store.update(
      "repositories",
      { id: req.params.id, ownerId: req.userId },
      { appLinkId: null, appRepoId: null },
    );
    connections.set(key(req), {
      gh,
      login: user.login,
      until: Date.now() + 3600000,
    });
    res.json({ login: user.login });
  });
  api.post(endpoint + "/disconnect", async (req, res) => {
    await store.update(
      "repositories",
      { id: req.params.id, ownerId: req.userId },
      { appLinkId: null, appRepoId: null },
    );
    connections.delete(key(req));
    res.json({ ok: true });
  });
  const selectionSchema = z.array(z.string().uuid()).min(1).max(4).optional();
  function chosen(row, selection) {
    if (!row.edits) {
      check(!selection, "This is a single-file proposal.", 400);
      return [{ edit: row.edit, fileId: row.fileId }];
    }
    const ids = selection || row.selection;
    check(ids?.length, "Select at least one file.", 400);
    const list = row.edits.filter((item) => ids.includes(item.fileId));
    check(
      list.length === ids.length,
      "Invalid or duplicate file selection.",
      400,
    );
    return list;
  }
  async function materialize(req, row, list) {
    return Promise.all(
      list.map(async ({ fileId, edit }) => {
        const file = await store.get("files", {
          ...scope(req),
          id: fileId,
          commitSha: row.snapshot,
        });
        check(file, "Source no longer available.");
        return { file, content: buildChange(file, edit) };
      }),
    );
  }
  api.get(endpoint + "/helper", (_req, res) =>
    res.json({ online: validation.online() }),
  );
  api.post(endpoint + "/:changeId/repair", async (req, res) => {
    const {
      selection,
      reportId,
      method,
      geminiConsent,
      shareFiles,
      previewOnly,
      previewId,
    } = z
      .object({
        selection: selectionSchema,
        reportId: z.string().uuid(),
        method: z.enum(["local", "gemini"]),
        previewOnly: z.boolean().optional(),
        previewId: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        geminiConsent: z.boolean().optional(),
        shareFiles: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    check(
      !(previewOnly || previewId) || method === "local",
      "Only local fixes support a preview.",
      400,
    );
    check(
      method === "local" || (geminiConsent && shareFiles),
      "Confirm sharing the selected files and diagnostics with Gemini.",
      403,
    );
    const { r } = await target(req);
    const where = { ...scope(req), id: req.params.changeId };
    check(
      !active.has(r.id) && !validation.busy(r.id),
      "Wait for current operation.",
    );
    active.add(r.id);
    try {
      const row = await store.get("proposals", where);
      check(
        row &&
          row.snapshot === r.commitSha &&
          !row.forward?.sha &&
          row.validation?.id === reportId &&
          row.validation.status === "failed",
        "Choose a failed report on the current snapshot.",
      );
      const list = chosen(row, selection),
        files = await materialize(req, row, list);
      check(
        row.validation.key === keyFor(row, files),
        "Selection changed. Run checks again.",
      );
      if (previewOnly) await throttle("preview:" + req.userId, 60, 60000);
      else await throttle("repair:" + req.userId, 20, 3600000);
      const edits = await repairProposal({
        files,
        list,
        report: row.validation,
        method,
        cfg,
        charge: () => countProposal(req),
        buildChange,
      });
      check(
        (await ready(req)).commitSha === row.snapshot,
        "Snapshot changed. Reopen Pull requests.",
      );
      const fingerprint = digest(JSON.stringify([row.id, reportId, edits]));
      if (previewOnly)
        return res.json({
          previewId: fingerprint,
          corrections: edits.flatMap(({ edit }, i) =>
            edit.repairs.slice(list[i].edit.repairs?.length || 0),
          ),
        });
      if (previewId)
        check(
          previewId === fingerprint,
          "The preview changed. Reopen the proposal and review the latest corrections.",
        );
      if (method === "local") {
        const found = await store.get("proposals", {
          ...scope(req),
          parentId: row.id,
          repairKey: fingerprint,
        });
        if (found) {
          check(
            !found.forward?.sha,
            "This correction has already been published. Open its history.",
          );
          return res.json(found);
        }
      }
      const saved = await store.insert("proposals", {
        repairKey: fingerprint,
        ...scope(req),
        snapshot: row.snapshot,
        kind: "repair",
        parentId: row.id,
        repairMethod: method,
        edits,
      });
      res.status(201).json(saved);
    } finally {
      active.delete(r.id);
    }
  });
  api.post(endpoint + "/:changeId/validate", async (req, res) => {
    const { selection } = z
      .object({ selection: selectionSchema, trusted: z.literal(true) })
      .strict()
      .parse(req.body);
    const { repo, r } = await target(req);
    const where = { ...scope(req), id: req.params.changeId };
    check(!active.has(r.id), "GitHub is busy.");
    active.add(r.id);
    try {
      const row = await store.get("proposals", where);
      check(
        row &&
          row.snapshot === r.commitSha &&
          !row.forward?.number &&
          row.verifiedAt,
        "Verify this snapshot on GitHub first.",
      );
      const list = chosen(row, selection);
      check(
        !row.edits ||
          (selection &&
            JSON.stringify(row.selection) ===
              JSON.stringify(list.map((x) => x.fileId))),
        "Verify this selection first.",
      );
      await throttle("validate:" + req.userId, 20, 3600000);
      const files = await materialize(req, row, list);
      res.status(202).json(await validation.queue(where, row, repo, files));
    } finally {
      active.delete(r.id);
    }
  });
  api.post(endpoint + "/:changeId/patch", async (req, res) => {
    const { r } = await target(req);
    const row = await store.get("proposals", {
      ...scope(req),
      id: req.params.changeId,
    });
    check(
      row && row.snapshot === r.commitSha,
      "Select a proposal for the current snapshot.",
    );
    const { selection } = z
      .object({ selection: selectionSchema })
      .strict()
      .parse(req.body);
    check(!row.edits || selection, "Select files for export.", 400);
    const files = await materialize(req, row, chosen(row, selection));
    res.set("Cache-Control", "no-store").json({
      patch: files
        .map(({ file, content }) =>
          unifiedPatch(file.path, file.content, content),
        )
        .join(""),
    });
  });
  api.post(endpoint + "/:changeId", async (req, res) => {
    const { action, approved, selection } = z
      .object({
        action: z.enum(["verify", "publish", "refresh", "close", "revert"]),
        approved: z.boolean().optional(),
        selection: selectionSchema,
      })
      .strict()
      .parse(req.body);
    const { r, repo, base } = await target(req);
    const where = { ...scope(req), id: req.params.changeId };
    const initial = await store.get("proposals", where);
    check(initial, "Proposal unavailable.", 404);
    check(
      !["verify", "publish"].includes(action) ||
        initial.snapshot === r.commitSha,
      "Archived proposal. Prepare a new change against the current revision.",
    );
    const conn = (await github.connection(req, r)) || connected(req);
    check(conn, "Connect GitHub for this snapshot first.", 403);
    const gh = (p, b, m) => conn.gh(base + p, b, m);

    await throttle("pulls:" + req.userId, 60, 3600000);
    const write = ["publish", "close", "revert"].includes(action);
    if (write)
      check(approved === true, "Review and approve the action first.", 400);
    check(
      !active.has(r.id) && !validation.busy(r.id),
      "Wait for the current checks or GitHub operation.",
    );
    active.add(r.id);
    let row;
    async function save(patch) {
      check(
        await store.update("proposals", where, patch),
        "This proposal no longer exists.",
      );
      Object.assign(row, patch);
    }
    try {
      row = await store.get("proposals", where);
      check(row, "Proposal unavailable.", 404);
      const currentRepo = await ready(req);
      const editing = action === "verify" || action === "publish";
      check(
        !editing ||
          (row.snapshot === currentRepo.commitSha &&
            row.snapshot === r.commitSha),
        "Archived proposal. Prepare a new change against the current revision.",
      );
      check(
        !row.edits || !editing || selection,
        "Confirm the file selection.",
        400,
      );
      check(
        editing || !selection,
        "Published changes have a fixed file selection.",
        400,
      );
      const list = chosen(row, selection);
      const ids = list.map((e) => e.fileId);
      if (row.edits && (action === "publish" || row.forward?.sha))
        check(
          JSON.stringify(ids) === JSON.stringify(row.selection),
          "Selection changed. Verify the selected files again.",
        );
      const meta = await gh("");
      check(
        meta.full_name?.toLowerCase() === repo.toLowerCase() &&
          !meta.private &&
          (!conn.githubId ||
            (String(meta.owner?.id) === conn.githubId &&
              meta.id === conn.repoId)) &&
          meta.default_branch === r.branch &&
          meta.owner?.login.toLowerCase() === conn.login.toLowerCase(),
        "Repository or default branch changed.",
      );
      const reverting = action === "revert";
      const prefix = reverting ? "undo" : "forward";
      const branch = "devpilot/" + (reverting ? "revert-" : "") + row.id;
      const state = row[prefix] || {};
      const update = async (patch) => {
        Object.assign(state, patch);
        await save({ [prefix]: state });
      };
      function matches(pr, ref, sha) {
        return (
          pr.head?.ref === ref &&
          pr.head.sha === sha &&
          pr.base?.ref === r.branch &&
          pr.head.repo?.full_name?.toLowerCase() === repo.toLowerCase()
        );
      }
      if (["refresh", "close", "revert"].includes(action)) {
        check(row.forward?.number, "Create a pull request first.");
        const pr = await gh("/pulls/" + row.forward.number);
        const status = pr.merged ? "merged" : pr.state;
        await save({
          forward: {
            ...row.forward,
            workflows: await workflowSummary(gh, pr.head?.sha),
            status,
            draft: !!pr.draft,
            checkedAt: new Date().toISOString(),
          },
        });
        if (action === "refresh") {
          if (row.undo?.number) {
            const undo = await gh("/pulls/" + row.undo.number);
            await save({
              undo: {
                ...row.undo,
                status: undo.merged ? "merged" : undo.state,
              },
            });
          }
          return res.json(row);
        }
        check(
          matches(pr, "devpilot/" + row.id, row.forward.sha),
          "PR head or target changed. Review it on GitHub.",
        );
        if (action === "close") {
          check(status === "open", "Only open PRs can be closed.");
          await gh("/pulls/" + pr.number, { state: "closed" }, "PATCH");
          await save({ forward: { ...row.forward, status: "closed" } });
          return res.json(row);
        }
        check(status === "merged", "Only a merged change can be reverted.");
      }
      if (state.number) return res.json(row);
      const current = await gh("/commits/" + encodeURIComponent(r.branch));
      const head = oid(current.sha);
      check(
        head === (state.base || (reverting ? head : r.commitSha)),
        "Default branch moved. Review the latest source before publishing.",
      );
      const tree = oid(current.commit.tree.sha);
      const entries = await gh("/git/trees/" + tree + "?recursive=1");
      const files = await materialize(req, row, list);
      if (action === "publish") requireReport(row, files);
      const updates = [];
      for (const { file, content } of files) {
        const item = entries.tree.find((e) => e.path === file.path);
        check(
          !entries.truncated &&
            item?.type === "blob" &&
            ["100644", "100755"].includes(item.mode) &&
            item.size <= 100000,
          "Source file unavailable or unsupported: " + file.path,
        );
        const blob = await gh("/git/blobs/" + oid(item.sha));
        check(
          blob.encoding === "base64" &&
            Buffer.from(blob.content, "base64").equals(
              Buffer.from(reverting ? content : file.content),
            ),
          "GitHub file differs from expected content: " +
            file.path +
            ". Review manually.",
        );
        updates.push({
          path: file.path,
          mode: item.mode,
          type: "blob",
          content: reverting ? file.content : content,
        });
      }
      if (action === "verify") {
        await save({
          verifiedAt: new Date().toISOString(),
          ...(row.edits ? { selection: ids } : {}),
        });
        return res.json(row);
      }
      check(row.verifiedAt, "Verify the GitHub snapshot first.");
      if(action==="publish"){
        check(!cfg.production,"Use the local Docker edition to publish a checked proposal.",403);
        const existing=await duplicatePR(gh,repo,r.branch,branch,head,updates,state.sha);
        if(existing) return res.status(409).json({code:"DUPLICATE_PR",number:existing,message:"These edits already exist in PR #"+existing+"."});
      }
      const title =
        (reverting ? "Revert DevPilot edit to " : "Update ") +
        (updates.length === 1
          ? updates[0].path
          : updates.length + " files with DevPilot");
      if (!state.sha) {
        check(
          conn.valid ? await conn.valid() : connected(req) === conn,
          "GitHub connection expired. Please reconnect.",
          403,
        );
        const created = await gh("/git/trees", {
          base_tree: tree,
          tree: updates,
        });
        const commit = await gh("/git/commits", {
          message: title,
          tree: oid(created.sha),
          parents: [head],
        });
        await update({ sha: oid(commit.sha), base: head, status: "prepared" });
      }
      // Reconcile a previous timeout without replacing a ref or opening duplicate PRs.
      check(
        conn.valid ? await conn.valid() : connected(req) === conn,
        "GitHub connection expired. Please reconnect.",
        403,
      );
      const refs = await gh("/git/matching-refs/heads/" + branch);
      const ref = refs.find((e) => e.ref === "refs/heads/" + branch);
      if (ref)
        check(
          ref.object.sha === state.sha,
          "Branch changed. Review manually on GitHub.",
        );
      else
        await gh("/git/refs", { ref: "refs/heads/" + branch, sha: state.sha });
      await update({ status: "branch" });
      const previous = await gh(
        "/pulls?state=all&head=" +
          encodeURIComponent(conn.login + ":" + branch),
      );
      const found = previous.find((p) => matches(p, branch, state.sha));
      check(
        conn.valid ? await conn.valid() : connected(req) === conn,
        "Reconnect and retry this proposal.",
        403,
      );
      const pr =
        found ||
        (await gh("/pulls", {
          head: branch,
          base: r.branch,
          draft: true,
          title,
          body:
            "DevPilot " +
            (reverting ? "rollback of #" + row.forward.number : "proposal") +
            ". Source and syntax checked. Review behavior and run project tests before merging.\n\n" +
            updates.map((u) => "- `" + u.path + "`").join("\n"),
        }));
      check(
        Number.isInteger(pr.number) && matches(pr, branch, state.sha),
        "Review the branch on GitHub.",
      );
      await update({
        number: pr.number,
        workflows: await workflowSummary(gh, state.sha),
        status: pr.merged_at ? "merged" : pr.state,
        draft: !!pr.draft,
        checkedAt: new Date().toISOString(),
      });
      res.json(row);
    } finally {
      active.delete(r.id);
    }
  });
  return {
    forget: (id) => {
      for (const k of connections.keys())
        if (k.endsWith(":" + id)) connections.delete(k);
    },
    busy: (id) => active.has(id) || validation.busy(id),
    clear: (sid) => {
      for (const k of connections.keys())
        if (k.startsWith(sid + ":")) connections.delete(k);
    },
  };
}
