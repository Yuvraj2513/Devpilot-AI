import { createHash } from "node:crypto";
import assert from "node:assert/strict";

// In-memory REST double. No fallback to the network.
export const fakeToken = "github_pat_" + "x".repeat(48);
export function githubFixture(head, content) {
  const full_name = "fixture/browser",
    tree = "a".repeat(40),
    blob = "b".repeat(40);
  const db = {
    head,
    content,
    login: "fixture",
    refs: [],
    prs: [],
    edits: [],
    trees: [],
    fail: false,
    commits: 0,
  };
  db.fetch = async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer " + fakeToken);
    assert.equal(options.redirect, "error");
    const body = options.body ? JSON.parse(options.body) : null;
    if (url === "https://api.github.com/user")
      return Response.json({ login: db.login });
    const base = "https://api.github.com/repos/" + full_name;
    assert.ok(url.startsWith(base));
    const p = url.slice(base.length);
    if (!p)
      return Response.json({
        full_name,
        owner: { login: "fixture" },
        default_branch: "main",
        private: false,
        permissions: { push: true },
      });
    if (p === "/commits/main")
      return Response.json({ sha: db.head, commit: { tree: { sha: tree } } });
    if (p === "/git/trees/" + tree + "?recursive=1")
      return Response.json({
        truncated: false,
        tree: [
          ...(db.css !== undefined
            ? [
                {
                  path: "App.css",
                  type: "blob",
                  mode: "100644",
                  sha: "d".repeat(40),
                  size: db.css.length,
                },
              ]
            : []),
          {
            path: "App.jsx",
            type: "blob",
            mode: "100644",
            sha: blob,
            size: db.content.length,
          },
        ],
      });
    if (p === "/git/blobs/" + "d".repeat(40) && db.css !== undefined)
      return Response.json({
        encoding: "base64",
        content: Buffer.from(db.css).toString("base64"),
      });
    if (p === "/git/blobs/" + blob)
      return Response.json({
        encoding: "base64",
        content: Buffer.from(db.content).toString("base64"),
      });
    if (p === "/git/trees") {
      assert.equal(body.base_tree, tree);
      if (db.css === undefined) {
        assert.equal(body.tree.length, 1);
        assert.equal(body.tree[0].path, "App.jsx");
      }
      db.trees.push(body.tree);
      db.edits.push(...body.tree.map((x) => x.content));
      return Response.json({ sha: "c".repeat(40) });
    }
    if (p === "/git/commits") {
      assert.deepEqual(body.parents, [db.head]);
      return Response.json({ sha: String(++db.commits).repeat(40) });
    }
    if (p.startsWith("/git/matching-refs/")) return Response.json(db.refs);
    if (p === "/git/refs") {
      assert.match(body.ref, /^refs\/heads\/devpilot\//);
      assert.ok(!db.refs.some((r) => r.ref === body.ref));
      db.refs.push({ ref: body.ref, object: { sha: body.sha } });
      return Response.json(db.refs.at(-1));
    }
    if (p.startsWith("/actions/runs?")) {
      const head = new URL(url).searchParams.get("head_sha");
      return Response.json({
        workflow_runs: [
          {
            name: "CI",
            head_sha: head,
            id: 10,
            status: "completed",
            conclusion: "success",
          },
          { name: "Different commit", head_sha: "other", id: 20 },
        ],
      });
    }
    if (p.startsWith("/pulls?")) return Response.json(db.prs);
    if (p === "/pulls") {
      assert.equal(body.draft, true);
      assert.equal(body.base, "main");
      const ref = db.refs.find((x) => x.ref === "refs/heads/" + body.head);
      const pr = {
        head: { ref: body.head, sha: ref.object.sha, repo: { full_name } },
        base: { ref: "main" },
        state: "open",
        number: db.prs.length + 1,
      };
      db.prs.push(pr);
      if (db.fail) throw Error("simulated dropped response");
      return Response.json(pr);
    }
    if (p.includes("/files?per_page=100")) {
      const pr=db.prs[Number(p.split("/")[2])-1];
      const edits=db.trees[Number(pr.head.sha[0])-1];
      return Response.json(edits.map(({path,content})=>({filename:path,status:"modified",sha:createHash("sha1").update("blob "+Buffer.byteLength(content)+"\0"+content).digest("hex")})));
    }
    if (p.startsWith("/pulls/")) {
      const pr = db.prs[Number(p.split("/").at(-1)) - 1];
      if (body) {
        assert.equal(options.method, "PATCH");
        assert.deepEqual(body, { state: "closed" });
        pr.state = "closed";
      }
      return Response.json(pr);
    }
    throw Error("Unexpected GitHub call");
  };
  return db;
}
