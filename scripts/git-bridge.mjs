// Run on the developer's machine, outside Docker. No arbitrary command or directory API.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { digest, token } from "../packages/core/src/security.js";
import {
  applyEdit,
  normalize,
  supported,
} from "../packages/core/src/changes.js";

const run = promisify(execFile);
function ensure(ok, message) {
  if (!ok) throw new Error(message);
}
function repoName(url) {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      url,
    );
  ensure(
    match,
    "Use a single standard HTTPS or SSH GitHub origin without embedded credentials.",
  );
  return match[1].toLowerCase();
}
function checkSyntax(name, text) {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const error = source.parseDiagnostics[0];
  if (error) {
    const location = source.getLineAndCharacterOfPosition(error.start || 0);
    throw new Error(
      "Syntax error on line " +
        (location.line + 1) +
        ". Revise the suggestion before applying.",
    );
  }
}

export async function openClone(directory) {
  const root = await fs.realpath(directory);
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_LITERAL_PATHSPECS: "1",
  };
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
  ])
    delete env[key];
  async function git(...args) {
    try {
      return (
        await run("git", args, {
          cwd: root,
          env,
          timeout: 90000,
          windowsHide: true,
        })
      ).stdout;
    } catch {
      throw new Error(
        "Git " +
          args[0] +
          " failed. Check the clone, Git identity and GitHub access in your terminal.",
      );
    }
  }
  ensure(
    (await fs.realpath((await git("rev-parse", "--show-toplevel")).trim())) ===
      root,
    "Choose the top-level folder of your Git clone.",
  );
  async function remote() {
    const fetchName = repoName(
      (await git("remote", "get-url", "--all", "origin")).trim(),
    );
    const pushName = repoName(
      (await git("remote", "get-url", "--push", "--all", "origin")).trim(),
    );
    ensure(fetchName === pushName, "Origin and push destination differ.");
    return fetchName;
  }
  const name = await remote();
  const head = async () => (await git("rev-parse", "HEAD")).trim();
  const branch = async () => (await git("branch", "--show-current")).trim();
  const status = () =>
    git("status", "--porcelain=v1", "-z", "--untracked-files=all");
  async function read(file) {
    ensure(supported(file), "Unsupported source path.");
    let target = root;
    for (const segment of file.split("/")) {
      target = path.join(target, segment);
      ensure(
        !(await fs.lstat(target)).isSymbolicLink(),
        "Symlinks are blocked.",
      );
    }
    const info = await fs.lstat(target);
    ensure(
      info.isFile() &&
        info.size <= 130000 &&
        info.nlink === 1 &&
        (await fs.realpath(target)) === target,
      "Choose a regular file in this clone.",
    );
    const entry = await git("ls-files", "--stage", "-z", "--", file);
    ensure(
      /^100(644|755) \w+ 0\t/.test(entry) &&
        entry.split("\t")[1] === file + "\0",
      "File must be tracked with matching case.",
    );
    const raw = await fs.readFile(target, "utf8");
    ensure(
      !raw.includes("\uFFFD") &&
        !normalize(raw).includes("\r") &&
        !(raw.includes("\r\n") && /(^|[^\r])\n/.test(raw)),
      "Use UTF-8 with consistent line endings.",
    );
    return { raw, target, mode: info.mode };
  }
  async function verify(data) {
    ensure(
      name === data.repo?.toLowerCase() && (await remote()) === name,
      "This clone belongs to a different repository.",
    );
    ensure(
      (await head()) === data.base,
      "The local commit differs from the imported snapshot. Sync and re-import first.",
    );
    for (const state of [
      "MERGE_HEAD",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "rebase-merge",
      "rebase-apply",
      "BISECT_LOG",
    ]) {
      const file = path.resolve(
        root,
        (await git("rev-parse", "--git-path", state)).trim(),
      );
      const active = await fs.stat(file).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      ensure(
        !active,
        "Finish the active Git operation before applying a change.",
      );
    }
    ensure(
      (await branch()) && !(await status()),
      "Start from a clean named branch. Save or commit local changes first.",
    );
    const { raw, target, mode } = await read(data.path);
    ensure(
      digest(normalize(raw)) === data.originalHash,
      "File differs from the imported source.",
    );
    const { before, next } = applyEdit(raw, data);
    ensure(before === data.before, "Original lines have changed.");
    checkSyntax(data.path, next);
    return {
      raw,
      target,
      mode,
      after: raw.includes("\r\n") ? next.replaceAll("\n", "\r\n") : next,
    };
  }
  let pending;
  return {
    name,
    async handle(action, data) {
      if (action === "/verify") {
        ensure(
          !pending?.applied || pending.pushed,
          "Finish the pending branch or restart the companion.",
        );
        await verify(data);
        pending = {
          data,
          id: randomUUID(),
          branch: "devpilot/" + randomUUID().slice(0, 12),
        };
        return { id: pending.id, branch: pending.branch };
      }
      const p = pending;
      ensure(p && p.id === data.id, "Verify this change again.");
      const { path: file, base } = p.data;
      if (action === "/apply") {
        ensure(!p.applied, "Already applied.");
        const { target, raw, after, mode } = await verify(p.data);
        await git("switch", "-c", p.branch, base);
        ensure(
          (await read(file)).raw === raw && !(await status()),
          "Working tree changed. Inspect the new branch.",
        );
        const temporary = target + "." + randomUUID() + ".tmp";
        try {
          await fs.writeFile(temporary, after, { flag: "wx", mode });
          ensure(
            (await read(file)).raw === raw,
            "File changed during apply. Inspect the branch.",
          );
          await fs.rename(temporary, target);
        } finally {
          await fs.rm(temporary, { force: true });
        }
        p.applied = digest(after);
        return { branch: p.branch };
      }
      ensure(
        action === "/push" && p.applied && !p.pushed && data.approved === true,
        "Review and approve the applied branch first.",
      );
      async function checkBranch() {
        ensure(
          (await branch()) === p.branch &&
            (await remote()) === name &&
            digest((await read(file)).raw) === p.applied,
          "Branch, origin or file changed. Inspect it manually.",
        );
      }
      await checkBranch();
      if (!p.commit) {
        ensure(
          (await head()) === base && (await status()) === " M " + file + "\0",
          "Only the approved unstaged file can be committed.",
        );
        await git(
          "commit",
          "--only",
          "-m",
          "Update " + file + " via DevPilot",
          "--",
          file,
        );
        p.commit = await head();
      }
      await checkBranch();
      ensure(
        (await head()) === p.commit &&
          !(await status()) &&
          (await git("rev-list", "--parents", "-n", "1", p.commit)).trim() ===
            p.commit + " " + base &&
          (await git("diff", "--name-only", "-z", base, p.commit)) ===
            file + "\0" &&
          normalize(await git("show", p.commit + ":" + file)) ===
            normalize((await read(file)).raw),
        "The committed diff has changed. Push blocked.",
      );
      await git(
        "-c",
        "push.followTags=false",
        "push",
        "--no-follow-tags",
        "--recurse-submodules=no",
        "origin",
        p.commit + ":refs/heads/" + p.branch,
      ).catch(() => {
        throw new Error(
          "Commit saved locally. Check GitHub sign-in and write access, then retry push.",
        );
      });
      p.pushed = true;
      return { branch: p.branch, commit: p.commit };
    },
  };
}

export function bridge(clone, secret) {
  let busy = false;
  const expires = Date.now() + 60 * 60 * 1000;
  return createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(body));
    };
    if (
      req.headers.host !== "127.0.0.1:4818" ||
      req.headers.origin !== "http://localhost:4000"
    )
      return reply(403, { error: "Open DevPilot at http://localhost:4000." });
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
    res.setHeader("Access-Control-Allow-Methods", "POST");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization",
    );
    if (req.method === "OPTIONS") return reply(204, {});
    if (
      req.method !== "POST" ||
      req.headers.authorization !== "Bearer " + secret ||
      Date.now() > expires
    )
      return reply(403, {
        error:
          "Check the pairing code or restart the companion after one hour.",
      });
    if (busy)
      return reply(409, { error: "A Git operation is already running." });
    busy = true;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        ensure(size <= 196608, "Request too large.");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      reply(200, await clone.handle(req.url, body));
    } catch (error) {
      reply(409, {
        error: error.code
          ? "Unable to access this file. Check its name and permissions."
          : error.message,
      });
    } finally {
      busy = false;
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    ensure(
      process.argv.length === 3,
      'Run node scripts/git-bridge.mjs "path-to-your-clone"',
    );
    const clone = await openClone(process.argv[2]);
    const secret = token();
    bridge(clone, secret)
      .on("error", () =>
        console.error("Port 4818 unavailable. Stop the other companion first."),
      )
      .listen(4818, "127.0.0.1", () => {
        console.log(
          "Connected to " +
            clone.name +
            " on 127.0.0.1:4818\nPaste this private pairing code only into http://localhost:4000 (valid 1 hour)\n" +
            secret +
            "\nPress Ctrl+C to disconnect.",
        );
      });
  } catch (e) {
    console.error(
      e.code ? "Cannot open that clone. Check the folder path." : e.message,
    );
    process.exitCode = 1;
  }
}
