import { config, createStore, runJob } from "@devpilot/core";
import { Worker } from "bullmq";
import IORedis from "ioredis";
if (!config.redis || !config.mongo)
  throw Error("Worker requires both REDIS_URL and MONGO_URL.");
const store = await createStore(config);
const connection = new IORedis(config.redis, { maxRetriesPerRequest: null });
const worker = new Worker(
  "devpilot-jobs",
  (job) => runJob(store, config, job.data.id),
  { connection, concurrency: 2 },
);
worker.on("failed", (job) => console.warn("Job failed", job?.id));
worker.on("error", () => console.error("Queue worker error"));
console.log("DevPilot worker ready");
async function stop() {
  await worker.close();
  await connection.quit();
  await store.close();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
