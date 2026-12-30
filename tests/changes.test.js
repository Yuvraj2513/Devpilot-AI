import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { LocalStore, digest } from "@devpilot/core";
import { applyEdit, supported, propose } from "../packages/core/src/changes.js";
import { openClone, bridge } from "../scripts/git-bridge.mjs";
import { createApp } from "../apps/api/src/app.js";

const text = "export function Page() {\n  return <p>Hello</p>;\n}\n";
const edit = {
  repo: "sample/hello",
  path: "App.jsx",
  originalHash: digest(text),
  first: 2,
  last: 2,
  before: "  return <p>Hello</p>;",
  replacement: "  return <p>Welcome</p>;",
};
const cfg = {
  aiMode: "gemini",
  geminiKey: "fake",
  jwtSecret: "unit-test-only",
};
function fakeGemini(t, result) {
  const real = global.fetch;
  return t.mock.method(global, "fetch", async (url, options) => {
    if (String(url).startsWith("http://127.0.0.1:")) return real(url, options);
    assert.ok(url.startsWith("https://generativelanguage.googleapis.com/"));
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(result) }] },
        },
      ],
    });
  });
}
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dp-change-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Local Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "core.autocrlf", "false");
  git("remote", "add", "origin", "https://github.com/sample/hello.git");
  const file = path.join(root, "App.jsx");
  await fs.writeFile(file, text.replaceAll("\n", "\r\n"));
  git("add", "App.jsx");
  git("commit", "-qm", "fixture");
  const data = { ...edit, base: git("rev-parse", "HEAD") };
  return { root, git, file, data, clone: await openClone(root) };
}

test("path, range, no-op and credential checks", () => {
  for (const s of [
    "../x.js",
    ".git/config.js",
    "src/.env.js",
    "foo\\a.ts",
    "src/node_modules/a.js",
    "/a.js",
    "app.d.ts",
    "npm.cmd",
    "App.jsx:ads",
  ])
    assert.equal(supported(s), false);
  for (const invalid of [
    { first: 0 },
    { last: 12 },
    { replacement: edit.before },
    { replacement: "const token = 'abcdefghijklmnop';" },
  ])
    assert.throws(() => applyEdit(text, { ...edit, ...invalid }));
});

test("refuse proposals outside the cited region", async (t) => {
  fakeGemini(t, { first: 1, last: 1, replacement: "function bad() {" });
  await assert.rejects(
    propose(
      cfg,
      { path: edit.path, content: text },
      { startLine: 2, endLine: 2 },
      "improve text",
    ),
    /citation/,
  );
});

test("API checks opt-in, owner and source before proposing a scoped edit", async (t) => {
  const store = new LocalStore(null);
  await store.init();
  const server = createApp({ store, cfg }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port + "/api/v1/";
  let cookie = "";
  const post = (url, body) =>
    fetch(origin + url, {
      method: "POST",
      headers: {
        cookie,
        "Content-Type": "application/json",
        "X-DevPilot-Request": "1",
      },
      body: JSON.stringify(body),
    });
  const registration = await post("auth/register", {
    email: "dev@example.invalid",
    password: "example-password",
  });
  cookie = registration.headers
    .getSetCookie()
    .map((x) => x.split(";")[0])
    .join("; ");
  const { id: ownerId } = await registration.json();
  const repo = await store.insert("repositories", {
    ownerId,
    status: "ready",
    commitSha: "test",
  });
  const scope = { repoId: repo.id, ownerId };
  const file = await store.insert("files", {
    ...scope,
    commitSha: "test",
    path: edit.path,
    content: text,
  });
  const ref = { fileId: file.id, path: file.path, startLine: 2, endLine: 2 };
  const item = {
    ...scope,
    role: "assistant",
    mode: "gemini",
    citations: [ref],
    content: "improve text",
  };
  const answer = await store.insert("messages", item);
  const foreign = await store.insert("messages", { ...item, ownerId: "other" });
  const finding = await store.insert("findings", {
    ...scope,
    ...ref,
    suggestion: "improve text",
  });
  const request = {
    kind: "message",
    fileId: file.id,
    sourceId: answer.id,
    geminiConsent: true,
  };
  const run = (args = {}) =>
    post("repositories/" + repo.id + "/changes", { ...request, ...args });
  const mock = fakeGemini(t, edit);
  assert.equal((await run({ geminiConsent: false })).status, 403);
  assert.equal((await run({ sourceId: foreign.id })).status, 404);
  assert.equal((await run({ index: 1 })).status, 404);
  assert.equal(
    mock.mock.calls.filter((c) => c.arguments[0].startsWith("https:")).length,
    0,
  );
  assert.equal((await (await run()).json()).before, edit.before);
  assert.equal(
    (await (await run({ kind: "finding", sourceId: finding.id })).json())
      .replacement,
    edit.replacement,
  );
});

test("companion blocks wrong repo, stale base, invalid syntax, dirty tree and post-apply drift", async (t) => {
  const { root, clone, data, git, file } = await fixture(t);
  for (const change of [
    { repo: "sample/other" },
    { base: "old" },
    { originalHash: "bad" },
    { replacement: "return <div>;" },
    { path: "../App.jsx" },
  ])
    await assert.rejects(clone.handle("/verify", { ...data, ...change }));
  const p = await clone.handle("/verify", data);
  const extra = path.join(root, "extra.txt");
  await fs.writeFile(extra, "user changes");
  await assert.rejects(clone.handle("/apply", p), /clean/);
  assert.equal(git("branch", "--show-current"), "main");
  await fs.unlink(extra);
  await clone.handle("/apply", p);
  assert.equal(git("branch", "--show-current"), p.branch);
  assert.equal(
    await fs.readFile(file, "utf8"),
    text.replace("Hello", "Welcome").replaceAll("\n", "\r\n"),
  );
  await assert.rejects(clone.handle("/push", p), /approve/);
  await fs.appendFile(file, "// edit");
  await assert.rejects(
    clone.handle("/push", { ...p, approved: true }),
    /changed/,
  );
  assert.equal(git("rev-parse", "HEAD"), data.base);
});

test("only authorized loopback requests reach the Git companion", async (t) => {
  const server = bridge(
    { handle: async () => ({ ok: true }) },
    "secret",
  ).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const { request } = await import("node:http");
  function send(origin, code, host = "127.0.0.1:4818") {
    return new Promise((resolve, reject) => {
      const r = request(
        {
          hostname: "127.0.0.1",
          port: server.address().port,
          path: "/verify",
          method: "POST",
          headers: { origin, Host: host, authorization: "Bearer " + code },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      r.on("error", reject);
      r.end("{}");
    });
  }
  const good = "http://localhost:4000";
  assert.equal(await send("https://untrusted.invalid", "secret"), 403);
  assert.equal(await send(good, "bad"), 403);
  assert.equal(await send(good, "secret", "other.invalid"), 403);
  assert.equal(await send(good, "secret"), 200);
});

test(
  "real local Git commit and branch push with isolated bare transport",
  { skip: process.platform === "win32" },
  async (t) => {
    const { data, git, root } = await fixture(t);
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dp-transport-"));
    t.after(() => fs.rm(temp, { recursive: true, force: true }));
    const bare = path.join(temp, "remote.git");
    git("init", "--bare", "-q", bare);
    const binary = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const original = { ...process.env };
    t.after(() => {
      process.env = original;
    });
    process.env.GIT_ALLOW_PROTOCOL = "file";
    process.env.DP_GIT = binary;
    process.env.DP_BARE = bare;
    process.env.PATH = temp + ":" + process.env.PATH;
    await fs.writeFile(
      path.join(temp, "git"),
      `#!/bin/sh
if [ "$3" = push ]; then
  [ "$6" = origin ] || exit 3
  exec "$DP_GIT" "$1" "$2" "$3" "$4" "$5" "$DP_BARE" "$7"
fi
exec "$DP_GIT" "$@"
`,
      { mode: 0o755 },
    );
    const isolated = await openClone(root);
    const p = await isolated.handle("/verify", data);
    await isolated.handle("/apply", p);
    const pushed = await isolated.handle("/push", { ...p, approved: true });
    assert.equal(
      git("--git-dir=" + bare, "rev-parse", "refs/heads/" + p.branch),
      pushed.commit,
    );
    assert.equal(git("rev-parse", "main"), data.base);
    assert.equal(git("status", "--porcelain"), "");
  },
);
