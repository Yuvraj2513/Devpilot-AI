import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createApp } from "../apps/api/src/app.js";
import { LocalStore, digest, runJob } from "@devpilot/core";

const sha = "a".repeat(40),
  newer = "b".repeat(40),
  content = "const value = 1;\n";
async function fixture(t) {
  const cfg = {
    origin: "http://localhost:4000",
    aiMode: "gemini",
    jwtSecret: "testing-only",
    githubApp: {
      slug: "test",
      clientId: "test-id",
      clientSecret: "client-secret",
      key: randomBytes(32).toString("hex"),
    },
  };
  const store = new LocalStore(null);
  const real = globalThis.fetch;
  let server, origin;
  const cookies = new Map();
  const jobs = [];
  async function start() {
    server = createApp({
      store,
      cfg,
      enqueue: async (id) => jobs.push(id),
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = "http://127.0.0.1:" + server.address().port;
    origin = address + "/api/v1";
    const current = server;
    t.after(() => current.close());
  }
  await start();
  async function send(path, body) {
    const response = await real(origin + path, {
      method: body ? "POST" : "GET",
      redirect: "manual",
      headers: {
        "X-DevPilot-Request": "1",
        "Content-Type": "application/json",
        cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; "),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of response.headers.getSetCookie()) {
      const [k, v] = c.split(";")[0].split("=");
      cookies.set(k, v);
    }
    const data =
      response.status === 303
        ? response.headers.get("location")
        : await response.json();
    assert.doesNotMatch(
      JSON.stringify(data),
      /access-test|refresh-test|client-secret/,
    );
    return { status: response.status, data };
  }
  const account = await send("/auth/register", {
    email: "test@example.org",
    password: "fixture-password",
  });
  const ownerId = account.data.id;
  const repo = await store.insert("repositories", {
    ownerId,
    githubOwner: "fixture",
    githubName: "sample",
    sourceUrl: "https://github.com/fixture/sample",
    branch: "main",
    commitSha: sha,
    status: "ready",
  });
  const scope = { ownerId, repoId: repo.id };
  const f = await store.insert("files", {
    ...scope,
    path: "App.jsx",
    commitSha: sha,
    content,
  });
  const row = await store.insert("proposals", {
    ...scope,
    fileId: f.id,
    snapshot: sha,
    edit: {
      path: f.path,
      first: 1,
      last: 1,
      originalHash: digest(content),
      before: content.trim(),
      replacement: "const value = 2;",
    },
  });
  const base = "/repositories/" + repo.id;
  const remote = {
    head: sha,
    refresh: 0,
    login: 0,
    deny: false,
    broken: false,
  };
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.redirect, "error");
    if (url === "https://github.com/login/oauth/access_token") {
      const params = new URLSearchParams(opts.body);
      if (params.has("refresh_token")) {
        assert.equal(params.get("grant_type"), "refresh_token");
        remote.refresh++;
      } else {
        assert.ok(params.get("code_verifier")?.length >= 43);
        remote.login++;
      }
      return Response.json({
        access_token: "access-test" + remote.refresh,
        refresh_token: "refresh-test" + remote.refresh,
        expires_in: 28800,
        refresh_token_expires_in: 100000,
      });
    }
    if (url === "https://api.github.com/user")
      return Response.json({ id: 42, login: "fixture" });
    if (url.endsWith("/user/installations?per_page=100"))
      return Response.json({
        installations: [
          {
            id: 8,
            account: { id: 42 },
            permissions: { contents: "write", pull_requests: "write" },
          },
        ],
      });
    if (url.includes("/user/installations/8/repositories?"))
      return Response.json({ repositories: remote.deny ? [] : [{ id: 91 }] });
    if (url === "https://api.github.com/repos/fixture/sample")
      return Response.json({
        id: 91,
        owner: { id: 42, login: "fixture" },
        private: false,
        default_branch: "main",
        full_name: "fixture/sample",
        permissions: { push: true },
      });
    if (url.endsWith("/commits/main"))
      return Response.json({ sha: remote.head, commit: { tree: { sha } } });
    if (url.includes("/git/trees/"))
      return Response.json({
        tree: [
          {
            sha,
            path: "App.jsx",
            type: "blob",
            size: content.length,
            mode: "100644",
          },
        ],
      });
    if (url.endsWith("/git/blobs/" + sha)) {
      if (remote.broken) return new Response("", { status: 503 });
      return Response.json({
        encoding: "base64",
        content: Buffer.from(
          remote.head === sha ? content : "const value = 3;\n",
        ).toString("base64"),
      });
    }
    throw Error("Unexpected network request");
  });
  async function begin(kind) {
    const start = await send("/github/" + kind, {});
    const u = new URL(start.data.url);
    assert.equal(u.host, "github.com");
    assert.equal(u.searchParams.get("code_challenge_method"), "S256");
    return "/github/callback?code=example&state=" + u.searchParams.get("state");
  }
  return {
    send,
    store,
    ownerId,
    base,
    begin,
    remote,
    cookies,
    start,
    cfg,
    row,
    processJob: () => runJob(store, cfg, jobs.shift()),
  };
}

test("OAuth state binds the browser and is single-use. Login only resolves linked GitHub IDs", async (t) => {
  const { begin, send, remote, cookies, ownerId } = await fixture(t);
  assert.match((await send(await begin("login"))).data, /unlinked$/);
  const cb = await begin("link"),
    binding = cookies.get("dp_oauth");
  cookies.delete("dp_oauth");
  assert.match((await send(cb)).data, /invalid$/);
  cookies.set("dp_oauth", binding);
  assert.match((await send(cb)).data, /linked$/);
  assert.match((await send(cb)).data, /invalid$/);
  assert.equal(remote.login, 2);
  await send("/auth/logout", {});
  assert.equal((await send("/me")).status, 401);
  assert.match((await send(await begin("login"))).data, /signed-in$/);
  assert.equal((await send("/me")).data.id, ownerId);
  await send("/auth/register", {
    email: "other@example.org",
    password: "test-password",
  });
  assert.match((await send(await begin("link"))).data, /conflict$/);
});
test("GitHub App verifies repository grants, restores after restart, refreshes once and disconnects", async (t) => {
  const { send, begin, base, remote, start, store, ownerId, row } =
    await fixture(t);
  await send(await begin("link"));
  remote.deny = true;
  assert.equal((await send(base + "/pulls/app", {})).status, 409);
  remote.deny = false;
  assert.equal((await send(base + "/pulls/app", {})).data.login, "fixture");
  assert.doesNotMatch(
    JSON.stringify(store.data),
    /access-test|refresh-test|client-secret/,
  );
  await start();
  assert.equal((await send(base + "/pulls")).data.viaApp, true);
  await store.update("githubLinks", { ownerId }, { until: 0 });
  const verify = () => send(base + "/pulls/" + row.id, { action: "verify" });
  assert.equal((await verify()).status, 200);
  assert.equal((await verify()).status, 200);
  assert.equal(remote.refresh, 1);
  await send(base + "/pulls/disconnect", {});
  assert.equal((await verify()).status, 403);
  await send(base + "/pulls/app", {});
  await send("/github/unlink", {});
  assert.equal((await verify()).status, 403);
  assert.equal((await store.list("githubLinks")).length, 0);
});
test("sync preserves previous files on failure, swaps snapshots and keeps old PR history read-only", async (t) => {
  const { base, send, remote, processJob, row } = await fixture(t);
  const old = (await send(base + "/conversations", {})).data.id;
  const sync = () => send(base + "/sync", {});
  const files = () => send(base + "/files");
  const oldId = (await files()).data[0].id;
  await sync();
  await processJob();
  assert.equal((await files()).data[0].id, oldId);
  remote.head = newer;
  remote.broken = true;
  assert.equal((await sync()).status, 202);
  assert.equal((await sync()).status, 409);
  await assert.rejects(processJob());
  assert.equal((await files()).data[0].id, oldId);
  remote.broken = false;
  await sync();
  await processJob();
  const current = (await files()).data;
  assert.equal(current.length, 1);
  assert.equal(current[0].commitSha, newer);
  assert.equal((await send(base + "/files/" + oldId)).status, 404);
  assert.notEqual((await send(base + "/conversations", {})).data.id, old);
  assert.equal(
    (
      await send("/conversations/" + old + "/messages", {
        question: "Old code",
        geminiConsent: true,
      })
    ).status,
    409,
  );
  assert.equal((await send(base + "/pulls")).data.rows[0].id, row.id);
  assert.equal(
    (
      await send(base + "/pulls/" + row.id, {
        action: "publish",
        approved: true,
      })
    ).status,
    409,
  );
});

test("optional setup validates input and generates independent storage keys", async () => {
  const { settings } = await import("../scripts/setup-github.mjs");
  const make = () =>
    settings(
      "https://github.com/apps/example-app",
      "Iv1.test-id",
      "a".repeat(40),
    );
  assert.match(make(), /^GITHUB_APP_SLUG=example-app\n/);
  assert.match(make(), /STORAGE_KEY=[a-f0-9]{64}\n$/);
  assert.notEqual(make(), make());
  assert.throws(() =>
    settings("myapp", "Iv1.test-id", "x".repeat(25) + "\nPORT=80"),
  );
});
