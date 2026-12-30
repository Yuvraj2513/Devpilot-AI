import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const session = ".data/validation-session",
  ready = ".data/validation-ready";
async function start() {
  const action = process.argv[2] || "start";
  mkdirSync(".data", { recursive: true });
  if (action === "stop") {
    writeFileSync(session, "stop");
    console.log(
      "Background helper stopping after the current job. Docker services remain available.",
    );
    return;
  }
  if (action === "start") {
    if (!existsSync(".env")) throw Error("Set up DevPilot with Docker first.");
    const result = spawnSync("docker", ["compose", "up", "-d"], {
      stdio: "inherit",
    });
    if (result.status !== 0) throw Error("Start Docker Desktop and retry.");
  }
  let online = false;
  for (let i = 0; i < 45; i++) {
    try {
      const r = await fetch("http://127.0.0.1:4000/api/v1/meta", {
        redirect: "error",
        signal: AbortSignal.timeout(1500),
      });
      if (r.ok && (await r.json()).version === "0.15.0") {
        online = true;
        break;
      }
    } catch {}
    await wait(1000);
  }
  if (!online)
    throw Error(
      "DevPilot 0.15.0 is unavailable. Run the upgrade again and check Docker.",
    );
  const instance = randomUUID();
  writeFileSync(session, instance);
  const child = spawn(process.execPath, ["scripts/validator.mjs", instance], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  let failed = false;
  child.once("error", () => {
    failed = true;
  });
  child.unref();
  for (let i = 0; i < 60; i++) {
    if (failed || child.exitCode !== null) break;
    if (existsSync(ready) && readFileSync(ready, "utf8") === instance) {
      console.log(
        "DevPilot and the background helper are ready. Open http://localhost:4000. Stop-Validation.cmd stops the helper.",
      );
      if (action === "start" && process.platform === "win32")
        spawnSync("explorer.exe", ["http://localhost:4000"]);
      return;
    }
    await wait(500);
  }
  if (readFileSync(session, "utf8") === instance)
    writeFileSync(session, "stop");
  throw Error(
    "Helper not ready. Check Docker and use Start-Validation.cmd for visible diagnostics.",
  );
}
start().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
