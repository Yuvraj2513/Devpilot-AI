import { readFileSync, writeFileSync } from "node:fs";
import { docker, compareChecks } from "./validation/runner.mjs";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const key = async () => {
  const value = await docker([
    "compose",
    "exec",
    "-T",
    "api",
    "cat",
    "/tmp/devpilot-checks-key",
  ]);
  if (!/^[a-f0-9]{64}$/.test(value))
    throw Error("Runner unavailable. Rebuild the DevPilot API.");
  return value;
};
async function main() {
  const instance = process.argv[2];
  const state = ".data/validation-session";
  function current() {
    if (!instance) return true;
    try {
      return readFileSync(state, "utf8") === instance;
    } catch {
      return false;
    }
  }
  let token = await key();
  async function call(path, data) {
    const r = await fetch("http://127.0.0.1:4000/api/v1/runner/" + path, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        "Content-Type": "application/json",
        "X-DevPilot-Request": "1",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(data),
    });
    if (!r.ok)
      throw Error(
        "Runner HTTP " +
          r.status +
          ". Restart the validation helper after API restarts.",
      );
    return r.json();
  }
  console.log(
    "DevPilot validation | Keep this window open. Only use with trusted local accounts.",
  );
  let ready = false;
  let retries = 0;
  while (current()) {
    let job;
    try {
      if (retries) token = await key();
      ({ job } = await call("claim", { protocol: 2 }));
      retries = 0;
    } catch (e) {
      if (++retries > 5) throw e;
      await wait(3000);
      continue;
    }
    if (!ready && instance && current())
      writeFileSync(".data/validation-ready", instance);

    if (!ready) {
      console.log(
        "Ready. Use Pull requests > Run project checks. Ctrl+C stops the helper.",
      );
      ready = true;
    }
    if (job) {
      console.log("Checking", job.repo, job.snapshot.slice(0, 8));
      const pulse = setInterval(
        () => call("pulse", { id: job.id }).catch(() => {}),
        12000,
      );
      try {
        const result = await compareChecks(job, async (progress) => {
          console.log(progress.phase, progress.step);
          await call("progress", { id: job.id, ...progress });
        });
        await call("result", { id: job.id, ...result });
        console.log(
          result.checks.map((x) => x.name + " " + x.state).join(" | "),
        );
      } catch (e) {
        console.error("Check interrupted.", e.message);
      } finally {
        clearInterval(pulse);
      }
    }
    await wait(3000);
  }
}
main().catch((e) => {
  console.error("Start Docker Desktop and the DevPilot API first.", e.message);
  process.exitCode = 1;
});
