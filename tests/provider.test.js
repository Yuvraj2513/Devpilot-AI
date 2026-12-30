import test from "node:test";
import assert from "node:assert/strict";
import {
  chunkFile,
  indexVectors,
  answerQuestion,
  reviewFile,
} from "@devpilot/core";
// Contract-level provider tests: fake network responses, no live key or paid calls.
test("configured embedding/index/retrieval adapters use tenant-scoped vectors and validated citations", async () => {
  const original = globalThis.fetch;
  const cfg = {
    aiMode: "openai",
    aiKey: "test-not-a-real-key",
    model: "mock-chat",
    embeddingModel: "mock-embedding",
    embeddingDim: 3,
    qdrant: "http://qdrant.test",
    qdrantKey: "",
  };
  const repo = { id: "repo-1", ownerId: "tenant-a", commitSha: "commit-1" };
  const file = {
    id: "file-1",
    path: "src/api.js",
    content: 'export const route = "/api";',
  };
  const chunks = chunkFile(file);
  let payload;
  const requests = [];
  const json = (x) =>
    new Response(JSON.stringify(x), {
      headers: { "Content-Type": "application/json" },
    });
  globalThis.fetch = async (url, options = {}) => {
    const path = String(url),
      body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body });
    if (path.endsWith("/embeddings"))
      return json({
        data: body.input.map((_, index) => ({
          index,
          embedding: [0.1, 0.2, 0.3],
        })),
      });
    if (path.endsWith("/collections/devpilot_chunks_3"))
      return json({ result: {} });
    if (path.includes("/points?wait=true")) {
      payload = body.points[0].payload;
      return json({ result: {} });
    }
    if (path.endsWith("/points/search"))
      return json({
        result: [
          { payload },
          { payload: { ...payload, ownerId: "wrong-tenant", id: "not-mine" } },
        ],
      });
    if (path.endsWith("/chat/completions")) {
      const input = JSON.parse(body.messages[1].content);
      if (input.question) {
        assert.equal(input.context.length, 1);
        assert.equal(input.context[0].id, payload.id);
        return json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "The API is /api.",
                  citations: [payload.id],
                }),
              },
            },
          ],
        });
      }
      return json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                findings: [
                  {
                    severity: "low",
                    title: "Example advisory",
                    explanation: "Verify route",
                    suggestion: "Document route",
                    startLine: 1,
                    endLine: 1,
                  },
                ],
              }),
            },
          },
        ],
      });
    }
    throw Error("Unexpected request");
  };
  try {
    await indexVectors(cfg, repo, chunks);
    assert.equal(payload.ownerId, "tenant-a");
    assert.equal(payload.repoId, "repo-1");
    assert.equal(payload.commitSha, "commit-1");
    const result = await answerQuestion(
      cfg,
      repo,
      [file],
      "What is the API route?",
    );
    assert.equal(result.citations[0].path, file.path);
    const search = requests.find((r) => r.path.endsWith("/points/search"));
    assert.deepEqual(
      search.body.filter.must.map((x) => x.match.value),
      ["tenant-a", "repo-1", "commit-1"],
    );
    const review = await reviewFile(cfg, file);
    assert.equal(review[0].source, "ai");
    assert.equal(review[0].evidence, file.content);
  } finally {
    globalThis.fetch = original;
  }
});
