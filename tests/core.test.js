import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  parseRepo,
  eligible,
  possibleSecret,
  hashPassword,
  verifyPassword,
  chunkFile,
  staticReview,
  lexicalRetrieve,
  validFindings,
  validateCitations,
  LocalStore,
  importSource,
} from "@devpilot/core";
test("canonical public GitHub URL validation", () => {
  assert.deepEqual(parseRepo("https://github.com/Example/Repo.git"), {
    owner: "Example",
    name: "Repo",
    sourceUrl: "https://github.com/example/repo",
  });
  for (const bad of [
    "http://github.com/a/b",
    "https://github.com.evil.net/a/b",
    "https://github.com@evil.net/a/b",
    "https://github.com:444/a/b",
    "https://github.com/a/b?x=1",
    "https://github.com/a/b/tree/main",
    "https://github.com/a/%2F",
    "file:///etc/passwd",
  ])
    assert.throws(() => parseRepo(bad));
});
test("secret and generated file exclusions", () => {
  assert.equal(eligible("src/server.ts", 500), true);
  for (const x of [
    ".env",
    "src/.env.local",
    "node_modules/x.js",
    "dist/main.js",
    "private_key.pem",
    "credentials.json",
    ".npmrc",
    "a.min.js",
    "package-lock.json",
    "image.png",
  ])
    assert.equal(eligible(x, 500), false);
  assert.equal(eligible("large.js", 100001), false);
  assert.equal(
    possibleSecret('const password = "some-long-secret-value"'),
    true,
  );
  assert.equal(possibleSecret("const password = req.body.password"), false);
});
test("password hashing verifies only the matching password", async () => {
  const h = await hashPassword("long-demo-password");
  assert.notEqual(h, "long-demo-password");
  assert.equal(await verifyPassword("long-demo-password", h), true);
  assert.equal(await verifyPassword("incorrect-password", h), false);
  assert.notEqual(h, await hashPassword("long-demo-password"));
});
test("chunk ranges preserve source line indexing and overlapping context", () => {
  const f = {
    id: "a",
    path: "file.js",
    content: Array.from({ length: 85 }, (_, i) => `line${i + 1}`).join("\n"),
  };
  const chunks = chunkFile(f);
  assert.equal(chunks[0].startLine, 1);
  assert.equal(chunks[1].startLine, 33);
  assert.equal(chunks.at(-1).endLine, 85);
  assert.equal(chunks[1].text.split("\n")[0], "line33");
});
test("static findings are source linked and bounded", () => {
  const f = {
    content:
      "const input = req.body.x;\nconst x = eval(input);\nconsole.log(x);",
  };
  const findings = staticReview(f);
  assert.equal(findings.length, 2);
  assert.equal(findings[0].startLine, 2);
  assert.equal(findings[0].severity, "high");
});
test("review rejects hallucinated line ranges and uses actual evidence", () => {
  const f = { content: "first\nsecond" };
  const base = {
    title: "Potential issue",
    severity: "low",
    explanation: "Example",
    suggestion: "Verify",
  };
  const result = validFindings(
    {
      findings: [
        { ...base, startLine: 2, endLine: 2 },
        { ...base, startLine: 5, endLine: 7 },
      ],
    },
    f,
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].evidence, "second");
});
test("citation validation rejects unknown or missing citations", () => {
  const chunks = [
    {
      id: "c",
      fileId: "f",
      path: "main.js",
      startLine: 2,
      endLine: 3,
      text: "getUser",
    },
  ];
  assert.equal(
    validateCitations({ answer: "Test", citations: ["c"] }, chunks).citations
      .length,
    1,
  );
  assert.equal(
    validateCitations({ answer: "Test", citations: ["c", "made-up"] }, chunks)
      .citations.length,
    0,
  );
  assert.equal(
    validateCitations({ answer: "Test", citations: [] }, chunks).citations
      .length,
    0,
  );
  assert.equal(lexicalRetrieve("Where does getUser work?", chunks).length, 1);
});
test("fixture import is real, bounded and repeatable", async () => {
  const a = await importSource({ demo: true }, {}),
    b = await importSource({ demo: true }, {});
  assert.equal(a.commitSha, b.commitSha);
  assert.equal(a.files.length, 5);
  assert.ok(
    a.files.find((f) => f.path === "server.js").content.includes("eval("),
  );
});
test("local persistence survives restart and enforces duplicate email", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dp-test-"));
  try {
    const file = path.join(dir, "store.json");
    const a = new LocalStore(file);
    await a.init();
    const user = await a.insert("users", { email: "one@example.com" });
    await assert.rejects(a.insert("users", { email: "one@example.com" }));
    const b = new LocalStore(file);
    await b.init();
    assert.equal((await b.get("users", { id: user.id })).email, user.email);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
