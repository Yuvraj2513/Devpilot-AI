import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url)),
).version;
function docker(...args) {
  const r = spawnSync("docker", ["compose", ...args], {
    cwd: root,
    timeout: 12000,
    encoding: "utf8",
    windowsHide: true,
  });
  return r.status === 0 ? r.stdout.trim() : null;
}
async function meta() {
  const response = await fetch("http://127.0.0.1:4000/api/v1/meta", {
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (response.ok) return response.json();
}
export async function diagnose(run = docker, read = meta) {
  const results = [];
  const add = (name, ok, hint) => results.push({ name, ok: Boolean(ok), hint });
  const services = run("ps", "--services", "--status", "running");
  const names = new Set(services?.split(/\s+/));
  const missing = ["api", "worker", "redis", "mongo", "qdrant"].filter(
    (x) => !names.has(x),
  );
  add(
    "Docker services",
    !missing.length,
    services === null
      ? "Start Docker Desktop and check docker compose ps."
      : "Start DevPilot. Missing services include " + missing.join(", "),
  );
  if (names.has("redis"))
    add(
      "Redis",
      run("exec", "-T", "redis", "redis-cli", "ping") === "PONG",
      "Inspect Redis logs.",
    );
  if (names.has("mongo"))
    add(
      "MongoDB",
      run(
        "exec",
        "-T",
        "mongo",
        "mongosh",
        "--quiet",
        "--eval",
        "db.adminCommand({ping:1}).ok",
      ) === "1",
      "Inspect Mongo logs.",
    );
  let data;
  try {
    data = await read();
  } catch {
    /* Startup or an invalid response */
  }
  add(
    "DevPilot API " + version,
    data?.version === version,
    "Check port 4000 and run the upgrade if the version differs.",
  );
  add(
    "Validation helper heartbeat",
    data?.helperReady === true,
    "Wait for startup or run Start-DevPilot.cmd.",
  );
  return results;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const results = await diagnose();
  for (const { name, ok, hint } of results)
    console.log(ok ? "PASS " + name : "CHECK " + name + " - " + hint);
  console.log(
    "Local status only. GitHub, Gemini and proposal checks are separate.",
  );
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}
