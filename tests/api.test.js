import test from "node:test";
import assert from "node:assert/strict";
import { LocalStore, runJob } from "@devpilot/core";
import { createApp } from "../apps/api/src/app.js";
test("authenticated end-to-end fixture workflow, citation integrity and tenant isolation", async (t) => {
  const store = new LocalStore(null);
  await store.init();
  const cfg = {
    jwtSecret: "test-only-secret-at-least-32-characters",
    production: false,
    origin: "http://localhost:5173",
    aiMode: "demo",
    chatDailyLimit: 1,
  };
  let jobs = Promise.resolve();
  const app = createApp({
    store,
    cfg,
    enqueue: async (id) => {
      jobs = jobs.then(() => runJob(store, cfg, id));
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  function client() {
    const cookies = new Map();
    return async (path, method = "GET", body, headers = {}) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-DevPilot-Request": "1",
          Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      for (const c of r.headers.getSetCookie()) {
        const pair = c.split(";")[0];
        const i = pair.indexOf("=");
        cookies.set(pair.slice(0, i), pair.slice(i + 1));
      }
      return { status: r.status, body: await r.json() };
    };
  }
  const a = client(),
    b = client(),
    anon = client();
  assert.equal((await anon("/repositories")).status, 401);
  assert.equal(
    (
      await anon(
        "/auth/register",
        "POST",
        { email: "bad@example.com", password: "long-password" },
        { Origin: "https://evil.invalid" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await a("/auth/register", "POST", {
        email: "a@example.com",
        password: "long-password-a",
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await b("/auth/register", "POST", {
        email: "b@example.com",
        password: "long-password-b",
      })
    ).status,
    201,
  );
  assert.equal((await a("/me")).body.email, "a@example.com");
  assert.equal((await a("/auth/refresh", "POST", {})).status, 200);
  assert.equal((await a("/repositories", "POST", { demo: true })).status, 400);
  const imported = await a("/repositories", "POST", {
    demo: true,
    consent: true,
  });
  assert.equal(imported.status, 202);
  const id = imported.body.repository.id;
  await jobs;
  assert.equal((await a(`/repositories/${id}`)).body.status, "ready");
  assert.equal((await b(`/repositories/${id}`)).status, 404);
  assert.equal((await b(`/repositories/${id}/files`)).status, 404);
  assert.equal((await b(`/jobs/${imported.body.jobId}`)).status, 404);
  assert.equal(
    (await a("/repositories", "POST", { demo: true, consent: true })).status,
    409,
  );
  const files = (await a(`/repositories/${id}/files`)).body;
  const f = files.find((x) => x.path === "server.js");
  assert.ok(f);
  assert.equal(f.content, undefined);
  const source = (await a(`/repositories/${id}/files/${f.id}`)).body;
  assert.ok(source.content.includes("eval("));
  const review = await a(`/repositories/${id}/reviews`, "POST", {
    fileId: f.id,
  });
  assert.equal(review.status, 202);
  await jobs;
  const rv = (await a(`/reviews/${review.body.review.id}`)).body;
  assert.equal(rv.status, "completed");
  assert.ok(rv.findings.length >= 1);
  assert.equal((await b(`/reviews/${rv.id}`)).status, 404);
  const finding = rv.findings[0];
  assert.equal(
    (await b(`/findings/${finding.id}`, "PATCH", { status: "resolved" }))
      .status,
    404,
  );
  assert.equal(
    (await a(`/findings/${finding.id}`, "PATCH", { status: "resolved" })).body
      .status,
    "resolved",
  );
  const conversation = (
    await a(`/repositories/${id}/conversations`, "POST", {})
  ).body;
  assert.equal((await anon("/usage/chat")).status, 401);
  assert.deepEqual((await a("/usage/chat")).body, {
    remaining: 1,
    limit: 1,
    resetsAt: null,
  });
  const answer = await a(`/conversations/${conversation.id}/messages`, "POST", {
    question: "Where is the calculate route?",
  });
  assert.equal(answer.status, 201);
  const exhausted = (await a("/usage/chat")).body;
  assert.equal(exhausted.remaining, 0);
  assert.ok(exhausted.resetsAt > Date.now());
  assert.equal((await b("/usage/chat")).body.remaining, 1);
  assert.equal(
    (
      await a(`/conversations/${conversation.id}/messages`, "POST", {
        question: "One more?",
      })
    ).status,
    429,
  );
  assert.deepEqual((await a("/usage/chat")).body, exhausted);
  assert.equal(answer.body.assistant.mode, "demo");
  assert.ok(answer.body.assistant.citations.length);
  assert.equal(
    (await b(`/conversations/${conversation.id}/messages`)).status,
    404,
  );
  assert.equal(
    (await a(`/conversations/${conversation.id}/messages`)).body.length,
    2,
  );
  assert.equal((await a(`/repositories/${id}`, "DELETE")).status, 200);
  assert.equal((await a(`/reviews/${rv.id}`)).status, 404);
  assert.equal((await a("/auth/logout", "POST", {})).status, 200);
  assert.equal((await a("/me")).status, 401);
  assert.equal(
    (
      await a("/auth/login", "POST", {
        email: "a@example.com",
        password: "long-password-a",
      })
    ).status,
    200,
  );
});
