import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../apps/api/src/app.js";
import { buildChange } from "../apps/api/src/pulls.js";
import { LocalStore, digest, possibleSecret } from "@devpilot/core";
import { githubFixture, fakeToken } from "./github-fixture.js";

const content = "const answer = 1;\n",
  snapshot = "f".repeat(40);
const edit = {
  first: 1,
  last: 1,
  path: "App.jsx",
  originalHash: digest(content),
  before: content.trim(),
  replacement: "const answer = 2;",
};
async function setup(t) {
  const store = new LocalStore(null);
  const runnerSecret = "test-runner-key";
  const server = createApp({
    runnerSecret,
    store,
    cfg: { jwtSecret: "only-for-test", aiMode: "gemini", geminiKey: "mock" },
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/api/v1/";
  const net = global.fetch;
  const gh = githubFixture(snapshot, content);
  gh.calls = 0;
  t.mock.method(global, "fetch", async (url, options) => {
    if (url.startsWith("https://generativelanguage.googleapis.com/")) {
      gh.calls++;
      gh.request = JSON.parse(
        JSON.parse(options.body).contents[0].parts[0].text,
      );
      return Response.json({
        candidates: [
          {
            finishReason: "STOP",
            content: { parts: [{ text: JSON.stringify(gh.suggestion) }] },
          },
        ],
      });
    }
    return gh.fetch(url, options);
  });
  let cookie = "";
  async function send(p, body) {
    const response = await net(base + p, {
      headers: {
        "Content-Type": "application/json",
        "X-DevPilot-Request": "1",
        cookie,
      },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
    if (p === "auth/register")
      cookie = response.headers
        .getSetCookie()
        .map((x) => x.split(";")[0])
        .join("; ");
    const data = await response.json();
    assert.ok(!JSON.stringify(data).includes(fakeToken));
    return { status: response.status, data };
  }
  const {
    data: { id: ownerId },
  } = await send("auth/register", {
    email: "test@example.org",
    password: "example-password",
  });
  const repo = await store.insert("repositories", {
    ownerId,
    githubOwner: "fixture",
    githubName: "browser",
    sourceUrl: "https://github.com/fixture/browser",
    commitSha: snapshot,
    branch: "main",
    status: "ready",
  });
  const scope = { ownerId, repoId: repo.id };
  const file = await store.insert("files", {
    ...scope,
    commitSha: snapshot,
    path: edit.path,
    content,
  });
  const row = await store.insert("proposals", {
    ...scope,
    fileId: file.id,
    snapshot,
    edit,
  });
  const url = "repositories/" + repo.id + "/pulls";
  const connect = () => send(url + "/connect", { token: fakeToken });
  const run = (action, approved = true) =>
    send(url + "/" + row.id, { action, approved });
  async function runner(route, body = {}, secret = runnerSecret) {
    const r = await net(base + "runner/" + route, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-DevPilot-Request": "1",
        Authorization: "Bearer " + secret,
      },
      body: JSON.stringify(
        route === "claim"
          ? { protocol: 2 }
          : route === "result"
            ? { baseline: body.checks, ...body }
            : body,
      ),
    });
    return { status: r.status, ...(await r.json()) };
  }
  const target = url + "/" + row.id;
  async function validate(path = target, selection, failed = false) {
    await runner("claim");
    assert.equal(
      (await send(path + "/validate", { trusted: true, selection })).status,
      202,
    );
    const { job } = await runner("claim");
    assert.ok(job);
    const checks = ["setup", "lint", "types", "test", "build"].map((name) => ({
      name,
      state:
        failed && name === "test"
          ? "failed"
          : name === "types"
            ? "skipped"
            : "passed",
      duration: 2,
      detail: "checked",
    }));
    assert.equal((await runner("result", { id: job.id, checks })).status, 200);
    return job;
  }
  return {
    gh,
    store,
    run,
    connect,
    url,
    send,
    file,
    scope,
    validate,
    runner,
    target,
    row,
  };
}
test("PR permissions, isolation and session disconnect", async (t) => {
  const { gh, store, run, connect, url, send } = await setup(t);
  assert.equal((await run("publish")).status, 403);
  gh.login = "different";
  assert.equal((await connect()).status, 403);
  gh.login = "fixture";
  assert.equal((await connect()).status, 200);
  assert.equal((await run("publish")).status, 409);
  assert.equal((await run("verify")).status, 200);
  assert.equal((await run("publish", false)).status, 400);
  assert.equal(gh.refs.length, 0);
  assert.ok(!JSON.stringify(store.data).includes(fakeToken));
  await send(url + "/disconnect", {});
  assert.equal((await run("verify")).status, 403);
  await send("auth/register", {
    email: "other@example.org",
    password: "other-password",
  });
  assert.equal((await send(url)).status, 404);
});
test("stale head and mismatched source block all writes", async (t) => {
  const { gh, run, connect, validate } = await setup(t);
  await connect();
  await run("verify");
  await validate();
  gh.head = "e".repeat(40);
  assert.equal((await run("publish")).status, 409);
  gh.head = snapshot;
  gh.content = "drift";
  assert.equal((await run("publish")).status, 409);
  assert.equal(gh.edits.length, 0);
});
test("draft retry after timeout reconciles the same PR, close preserves branch", async (t) => {
  const { gh, run, connect, validate } = await setup(t);
  await connect();
  await run("verify");
  await validate();
  gh.fail = true;
  assert.equal((await run("publish")).status, 424);
  assert.equal((await run("publish")).data.forward.number, 1);
  assert.equal((await run("publish")).data.forward.number, 1);
  assert.equal(gh.prs.length, 1);
  assert.equal((await run("close", false)).status, 400);
  assert.equal((await run("close")).data.forward.status, "closed");
  assert.equal(gh.refs.length, 1);
});
test("merged rollback requires unchanged file and uses new draft PR", async (t) => {
  const { gh, run, connect, validate } = await setup(t);
  await connect();
  await run("verify");
  await validate();
  await run("publish");
  assert.equal((await run("revert")).status, 409);
  gh.prs[0].merged = true;
  gh.head = "e".repeat(40);
  assert.equal((await run("refresh")).data.forward.status, "merged");
  assert.equal((await run("revert")).status, 409);
  gh.content = gh.edits[0];
  assert.equal((await run("revert")).data.undo.number, 2);
  assert.deepEqual(gh.edits, ["const answer = 2;\n", content]);
  assert.equal(gh.refs.length, 2);
});
test("syntax guard, fine-grained secret filter and CRLF handling", () => {
  const file = { path: edit.path, content: content.replace("\n", "\r\n") };
  assert.equal(buildChange(file, edit), "const answer = 2;\r\n");
  assert.throws(
    () => buildChange(file, { ...edit, replacement: "const = ;" }),
    /Syntax/,
  );
  assert.ok(possibleSecret(fakeToken));
});

async function bundleFixture(t) {
  const base = await setup(t);
  const { file, scope, gh, store, send, url } = base;
  gh.css = ".title { color: red; }\n";
  const css = await store.insert("files", {
    ...scope,
    commitSha: snapshot,
    path: "App.css",
    content: gh.css,
  });
  const selection = [file.id, css.id];
  gh.suggestion = {
    edits: [
      { path: "App.jsx", first: 1, last: 1, replacement: "const answer = 3;" },
      {
        path: "App.css",
        first: 1,
        last: 1,
        replacement: ".title { color: teal; }",
      },
    ],
  };
  const prepare = (extra = {}) =>
    send("repositories/" + scope.repoId + "/bundles", {
      snapshot,
      fileIds: selection,
      geminiConsent: true,
      shareFiles: true,
      instruction: "Update answer and title",
      ...extra,
    });
  return { ...base, prepare, selection, css };
}
test("multi-file input is bounded by consent, credentials, snapshot and ownership", async (t) => {
  const { gh, prepare, selection, store, scope, css } = await bundleFixture(t);
  const other = await store.insert("files", {
    ...scope,
    ownerId: "other",
    commitSha: snapshot,
    path: "Other.jsx",
    content,
  });
  for (const body of [
    { geminiConsent: false },
    { shareFiles: false },
    { snapshot: "a".repeat(40) },
    { fileIds: [selection[0], other.id] },
    { fileIds: [css.id, css.id] },
    { instruction: fakeToken },
  ])
    assert.ok((await prepare(body)).status >= 400);
  await store.update("files", { id: css.id }, { content: "a".repeat(65000) });
  assert.equal((await prepare()).status, 422);
  await store.update("files", { id: css.id }, { content: fakeToken });
  assert.equal((await prepare()).status, 422);
  assert.equal(gh.calls, 0);
});
test("invalid CSS, missing, duplicate or invented files save no partial proposal", async (t) => {
  const { prepare, gh, store } = await bundleFixture(t);
  const [jsx, css] = gh.suggestion.edits;
  for (const edits of [
    [jsx],
    [jsx, jsx],
    [jsx, { ...css, path: "other.css" }],
    [jsx, { ...css, replacement: ".title {" }],
    [jsx, { ...css, replacement: fakeToken }],
  ]) {
    gh.suggestion = { edits };
    assert.equal((await prepare()).status, 422);
  }
  assert.equal((await store.list("proposals", { kind: "bundle" })).length, 0);
});
test("batch verifies all files, publishes one tree and draft, reverts atomically", async (t) => {
  const { prepare, gh, selection, url, connect, send, validate } =
    await bundleFixture(t);
  const response = await prepare();
  assert.equal(response.status, 201);
  assert.equal(gh.calls, 1);
  assert.deepEqual(
    gh.request.sources.map((x) => x.path),
    ["App.jsx", "App.css"],
  );
  assert.equal((await send("usage/changes")).data.remaining, 9);
  const target = url + "/" + response.data.id;
  const action = (action, extra = {}) => send(target, { action, ...extra });
  const patch = await send(target + "/patch", { selection });
  assert.ok(patch.data.patch.includes("+++ b/App.css"));
  assert.ok(patch.data.patch.includes("+++ b/App.jsx"));
  await connect();
  assert.equal((await action("verify", { selection })).status, 200);
  assert.equal((await action("publish", { selection })).status, 400);
  assert.equal(
    (await action("publish", { selection: [selection[0]], approved: true }))
      .status,
    409,
  );
  const publish = () => action("publish", { selection, approved: true });
  const job = await validate(target, selection);
  assert.deepEqual(
    job.files.map((f) => f.path),
    ["App.jsx", "App.css"],
  );
  const original = gh.css;
  gh.css = "drift";
  assert.equal((await publish()).status, 409);
  assert.equal(gh.trees.length, 0);
  gh.css = original;
  gh.fail = true;
  assert.equal((await publish()).status, 424);
  assert.equal((await publish()).status, 200);
  assert.equal(gh.trees.length, 1);
  assert.deepEqual(
    gh.trees[0].map((f) => f.path),
    ["App.jsx", "App.css"],
  );
  assert.equal(gh.commits, 1);
  assert.equal(gh.prs.length, 1);
  gh.prs[0].merged = true;
  gh.head = "e".repeat(40);
  gh.content = gh.edits[0];
  assert.equal((await action("revert", { approved: true })).status, 409);
  assert.equal(gh.trees.length, 1);
  gh.css = gh.edits[1];
  assert.equal((await action("revert", { approved: true })).status, 424);
  assert.equal((await action("revert", { approved: true })).status, 200);
  assert.deepEqual(
    gh.trees[1].map((e) => e.content),
    [content, original],
  );
});
test("publishing a verified subset includes only that file and locks selection", async (t) => {
  const { prepare, gh, selection, url, connect, send, validate } =
    await bundleFixture(t);
  const target = url + "/" + (await prepare()).data.id;
  await connect();
  for (const ids of [
    undefined,
    [],
    [selection[1], selection[1]],
    ["bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"],
  ])
    assert.ok(
      (await send(target, { action: "verify", selection: ids })).status >= 400,
    );
  const subset = [selection[1]];
  assert.equal(
    (await send(target, { action: "verify", selection: subset })).status,
    200,
  );
  await validate(target, subset);
  assert.equal(
    (
      await send(target, {
        action: "publish",
        selection: subset,
        approved: true,
      })
    ).status,
    200,
  );
  assert.deepEqual(
    gh.trees[0].map((x) => x.path),
    ["App.css"],
  );
  assert.equal(
    (await send(target, { action: "verify", selection })).status,
    409,
  );
});

test("project checks require verification and trusted runner. Failed and expired reports block publication", async (t) => {
  const { target, runner, row, connect, run, send, store, validate, gh } =
    await setup(t);
  assert.equal((await runner("claim", {}, "wrong")).status, 403);
  assert.equal(
    (await send(target + "/validate", { trusted: true })).status,
    409,
  );
  await connect();
  await run("verify");
  assert.equal(
    (await send(target + "/validate", { trusted: false })).status,
    400,
  );
  assert.equal(
    (await send(target + "/validate", { trusted: true })).status,
    409,
  );
  assert.equal((await run("publish")).status, 409);
  await validate(target, undefined, true);
  assert.equal((await run("publish")).status, 409);
  await validate();
  const saved = await store.get("proposals", { id: row.id });
  assert.equal(saved.checkHistory[0].status, "failed");
  assert.equal(saved.validation.status, "passed");
  await store.update(
    "proposals",
    { id: row.id },
    { validation: { ...saved.validation, expires: Date.now() - 10 } },
  );
  assert.equal((await run("publish")).status, 409);
  assert.equal(gh.commits, 0);
});
test("runner lease is exclusive, output sanitized, no incomplete success or replay", async (t) => {
  const { runner, target, send, connect, run, url } = await setup(t);
  await connect();
  await run("verify");
  await runner("claim");
  assert.equal(
    (await send(target + "/validate", { trusted: true })).status,
    202,
  );
  const { job } = await runner("claim");
  assert.equal((await runner("claim")).job, null);
  assert.equal((await run("publish")).status, 409);
  const checks = [{ name: "setup", state: "passed", duration: 1, detail: "" }];
  assert.equal((await runner("result", { id: job.id, checks })).status, 422);
  checks[0] = { ...checks[0], state: "failed", detail: fakeToken };
  const failedSetup = { id: job.id, baseline: checks, checks: [] };
  assert.equal((await runner("result", failedSetup)).status, 200);
  assert.equal((await runner("result", failedSetup)).status, 409);
  assert.match(
    (await send(url)).data.rows[0].validation.baseline[0].detail,
    /hidden/,
  );
});
test("verified selection and proposal content must match check evidence", async (t) => {
  const { prepare, gh, selection, url, connect, send, validate, store } =
    await bundleFixture(t);
  const { data } = await prepare();
  const target = url + "/" + data.id;
  await connect();
  const verify = (selection) => send(target, { action: "verify", selection });
  const publish = (selection) =>
    send(target, { action: "publish", approved: true, selection });
  await verify(selection);
  await validate(target, selection);
  await verify([selection[0]]);
  assert.equal((await publish([selection[0]])).status, 409);
  await verify(selection);
  const row = await store.get("proposals", { id: data.id });
  row.edits[0].edit.replacement = "const answer = 999;";
  await store.update("proposals", { id: data.id }, { edits: row.edits });
  assert.equal((await publish(selection)).status, 409);
  assert.equal(gh.trees.length, 0);
});
test("Gemini repair requires explicit sharing, verified failed selection and review of a separate revision", async (t) => {
  const { gh, prepare, selection, connect, send, validate, url, store } =
    await bundleFixture(t);
  const { data } = await prepare();
  await connect();
  const path = url + "/" + data.id;
  await send(path, { action: "verify", selection });
  await validate(path, selection, true);
  const parent = await store.get("proposals", { id: data.id });
  const body = {
    method: "gemini",
    reportId: parent.validation.id,
    selection,
    geminiConsent: true,
    shareFiles: true,
  };
  const repair = (extra) => send(path + "/repair", { ...body, ...extra });
  assert.equal((await repair({ shareFiles: false })).status, 403);
  assert.equal((await repair({ geminiConsent: false })).status, 403);
  assert.equal(
    (await repair({ selection: selection.slice(0, 1) })).status,
    409,
  );
  assert.equal(gh.calls, 1);
  const fix = {
    path: "App.jsx",
    first: 1,
    last: 1,
    replacement: "const answer = 4;",
  };
  for (const invalid of [
    [{ ...fix, path: "extra.jsx" }],
    [fix, fix],
    [{ ...fix, replacement: "// eslint-disable-next-line" }],
    [{ ...fix, replacement: "const a = (" }],
  ]) {
    gh.suggestion = { edits: invalid };
    assert.equal((await repair()).status, 422);
  }
  gh.suggestion = { edits: [fix] };
  const result = await repair();
  assert.equal(result.status, 201);
  const revision = result.data,
    child = url + "/" + revision.id;
  assert.notEqual(revision.id, data.id);
  assert.equal(revision.parentId, data.id);
  assert.equal(revision.verifiedAt, undefined);
  assert.equal(revision.validation, undefined);
  assert.equal(gh.request.sources[0].lines[0][1], "const answer = 3;");
  assert.deepEqual(gh.request.failures, [{ name: "test", detail: "checked" }]);
  assert.equal(
    (await send(child, { action: "publish", approved: true, selection }))
      .status,
    409,
  );
  assert.equal(
    (await send(child, { action: "verify", selection })).status,
    200,
  );
  assert.equal(
    (await send(child, { action: "publish", approved: true, selection }))
      .status,
    409,
  );
  const job = await validate(child, selection);
  assert.equal(job.files[0].content, "const answer = 4;\n");
  assert.equal(job.files[1].content, ".title { color: teal; }\n");
  assert.equal(gh.commits, 0);
  assert.deepEqual(await store.get("proposals", { id: data.id }), parent);
});
test("progress and result require a matching job and baseline. A new failure blocks publication", async (t) => {
  const { runner, connect, run, send, url, target } = await setup(t);
  await connect();
  await run("verify");
  await runner("claim");
  await send(target + "/validate", { trusted: true });
  const { job } = await runner("claim");
  const id = job.id;
  const baseline = ["setup", "lint", "types", "test", "build"].map((name) => ({
    name,
    state: "passed",
    detail: "ok",
    duration: 8,
  }));
  const checks = structuredClone(baseline);
  checks[1].state = "failed";
  assert.equal(
    (
      await runner("progress", {
        id,
        phase: "proposal",
        step: "types",
        baseline,
        checks: checks.slice(0, 2),
      })
    ).status,
    200,
  );
  const read = async () => (await send(url)).data.rows[0].validation;
  assert.equal((await read()).step, "types");
  assert.equal(
    (await runner("result", { id, baseline: [], checks })).status,
    422,
  );
  assert.equal((await runner("result", { id, baseline, checks })).status, 200);
  assert.equal((await read()).checks[1].comparison, "New failure");
  assert.equal((await read()).status, "failed");
  assert.equal((await run("publish")).status, 409);
  assert.equal(
    (
      await runner("progress", {
        id,
        phase: "proposal",
        step: "types",
        baseline,
        checks: checks.slice(0, 2),
      })
    ).status,
    409,
  );
});

test("local preview is read-only, stale approval is rejected, replay reuses the same revision", async (t) => {
  const { runner, connect, run, send, url, target, store, row } =
    await setup(t);
  await store.update(
    "proposals",
    { id: row.id },
    {
      edit: {
        ...row.edit,
        replacement: "import { LineChart } from 'recharts';\nconst answer = 2;",
      },
    },
  );
  await connect();
  await run("verify");
  await runner("claim");
  assert.equal(
    (await send(target + "/validate", { trusted: true })).status,
    202,
  );
  const { job } = await runner("claim");
  const checks = ["setup", "lint", "types", "test", "build"].map((name) => ({
    name,
    state: name === "lint" ? "failed" : "passed",
    duration: 2,
    detail:
      name === "lint"
        ? "/work/app/App.jsx\n  1:10 error 'LineChart' is defined but never used no-unused-vars"
        : "ok",
  }));
  assert.equal((await runner("result", { id: job.id, checks })).status, 200);
  const repair = (extra) =>
    send(target + "/repair", { method: "local", reportId: job.id, ...extra });
  assert.equal(
    (await repair({ previewOnly: true, method: "gemini" })).status,
    400,
  );
  const preview = await repair({ previewOnly: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.corrections.length, 1);
  assert.equal((await repair({ previewId: "0".repeat(64) })).status, 409);
  assert.equal((await send(url)).data.rows.length, 1);
  const { previewId } = preview.data;
  const first = await repair({ previewId }),
    second = await repair({ previewId });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(first.data.id, second.data.id);
  assert.equal((await send(url)).data.rows.length, 2);
  assert.equal((await run("publish")).status, 409);
});
test("an incomplete original run cannot unlock a clean proposal", async (t) => {
  const { runner, connect, run, send, url, target } = await setup(t);
  await connect();
  await run("verify");
  await runner("claim");
  await send(target + "/validate", { trusted: true });
  const { job } = await runner("claim");
  const checks = ["setup", "lint", "types", "test", "build"].map((name) => ({
    name,
    state: "passed",
    duration: 1,
    detail: "ok",
  }));
  const baseline = [checks[0], { ...checks[1], state: "failed" }];
  assert.equal(
    (await runner("result", { id: job.id, checks, baseline })).status,
    200,
  );
  assert.equal((await send(url)).data.rows[0].validation.status, "failed");
  assert.equal((await run("publish")).status, 409);
});

test("two independent multi-file proposals with identical results link to the first PR without extra writes",async t=>{
 const {prepare, gh, selection, url, connect, send, validate}=await bundleFixture(t);
 await connect();
 async function readyProposal(){
   const response=await prepare();
   assert.equal(response.status,201);
   const target=url+"/"+response.data.id;
   assert.equal((await send(target,{action:"verify",selection})).status,200);
   await validate(target,selection);
   return target;
 }
 const publish=target=>send(target,{action:"publish",approved:true,selection});
 const first=await readyProposal();
 assert.equal((await publish(first)).status,200);
 const second=await readyProposal();
 assert.notEqual(first,second);
 const result=await publish(second);
 assert.equal(result.status,409);
 assert.equal(result.data.code,"DUPLICATE_PR");
 assert.equal(result.data.number,1);
 assert.deepEqual([gh.trees.length,gh.commits,gh.refs.length,gh.prs.length],[1,1,1,1]);
 gh.prs[0].state="closed";
 assert.equal((await publish(second)).status,200);
 assert.equal(gh.prs.length,2);
});
test("a similar PR with different content does not block publishing",async t=>{
 const {run,connect,validate,gh}=await setup(t);
 await connect(); await run("verify");await validate();
 gh.prs.push({number:1,state:"open",base:{ref:"main"},head:{ref:"devpilot/another",sha:"1".repeat(40),repo:{full_name:"fixture/browser"}}});
 gh.trees.push([{path:"App.jsx",content:"different"}]);
 assert.equal((await run("publish")).status,200);
 assert.equal(gh.prs.length,2);
});
