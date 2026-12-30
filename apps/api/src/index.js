import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { config, createStore, runJob } from "@devpilot/core";
import { createApp } from "./app.js";
import IORedis from "ioredis";
import { Queue } from "bullmq";
const store = await createStore(config);
const redis = config.redis
  ? new IORedis(config.redis, { maxRetriesPerRequest: 1 })
  : null;
const queue = redis ? new Queue("devpilot-jobs", { connection: redis }) : null;
let pending = Promise.resolve();
const enqueue = async (id) => {
  if (queue) {
    await queue.add(
      "process",
      { id },
      { jobId: id, attempts: 1, removeOnComplete: 100, removeOnFail: 200 },
    );
    return;
  }
  pending = pending
    .then(() => runJob(store, config, id))
    .catch((e) => console.warn("Job failed:", e.code || "PROCESSING_ERROR"));
};
if (!queue)
  for (const job of [
    ...(await store.list("jobs", { status: "queued" })),
    ...(await store.list("jobs", { status: "running" })),
  ])
    await enqueue(job.id);
const runnerSecret =
  process.env.DEVPILOT_LOCAL_CHECKS === "1"
    ? randomBytes(32).toString("hex")
    : undefined;
if (runnerSecret)
  writeFileSync("/tmp/devpilot-checks-key", runnerSecret, { mode: 0o600 });
const app = createApp({ store, cfg: config, enqueue, redis, runnerSecret });
const server = app.listen(config.port, () =>
  console.log(
    `DevPilot API listening on http://localhost:${config.port} (${config.aiMode} mode)`,
  ),
);
async function shutdown() {
  server.close();
  await pending;
  await queue?.close();
  await redis?.quit();
  await store.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
