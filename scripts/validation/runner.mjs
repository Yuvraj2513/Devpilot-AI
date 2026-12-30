import { getArchive } from "./archive.mjs";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
const setup = readFileSync(new URL("./setup.mjs", import.meta.url), "utf8");
const clean = (text) =>
  text
    .replace(/\x1b\[[0-9;]*[a-z]/gi, "")
    .replace(/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/\b[\w-]{36,}\b/g, "[hidden]")
    .trim()
    .slice(-1600);
export function docker(args, input = "", timeout = 20000) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });
    let stdout = "",
      stderr = "",
      timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeout);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.stdout.on("data", (chunk) => {
      stdout = (stdout + chunk).slice(-6000);
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-6000);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && !timedOut) resolve(stdout.trim());
      else
        reject(
          Error(
            timedOut
              ? "Time limit exceeded. The check was stopped."
              : clean(stdout + "\n" + stderr) || "Docker check exited early.",
          ),
        );
    });
  });
}
export async function runChecks(job, exec = docker, progress = async () => {}) {
  const name = "devpilot-check-" + randomUUID();
  const results = [];
  let started = Date.now(),
    step = "setup";
  const add = (state, detail) =>
    results.push({
      name: step,
      state,
      detail: clean(detail),
      duration: Date.now() - started,
    });
  await progress("setup", []);
  try {
    await exec(
      [
        "run",
        "-d",
        "--rm",
        "--name",
        name,
        "--network",
        "bridge",
        "--read-only",
        "--user",
        "1000:1000",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--memory=1536m",
        "--memory-swap=1536m",
        "--cpus=1",
        "--pids-limit=128",
        "--tmpfs",
        "/work:rw,exec,nosuid,nodev,size=640m,uid=1000,gid=1000,mode=0700",
        "--tmpfs",
        "/tmp:rw,nosuid,nodev,size=160m,uid=1000,gid=1000,mode=0700",
        "-e",
        "HOME=/tmp",
        "-e",
        "CI=true",
        "-e",
        "npm_config_cache=/tmp/npm",
        "-e",
        "NODE_OPTIONS=--max-old-space-size=768",
        "node:22-bookworm-slim",
        "sleep",
        "850",
      ],
      "",
      100000,
    );
    const prepare = (input, timeout) =>
      exec(
        ["exec", "-i", name, "node", "--input-type=module", "-e", setup],
        JSON.stringify(input),
        timeout,
      );
    await prepare({ repo: job.repo, snapshot: job.snapshot, archive: job.archive }, 270000);
    await exec(["network", "disconnect", "bridge", name]);
    const networks = JSON.parse(
      await exec([
        "inspect",
        "--format",
        "{{json .NetworkSettings.Networks}}",
        name,
      ]),
    );
    if (!networks || Object.keys(networks).length)
      throw Error(
        "Could not confirm network isolation. No project scripts executed.",
      );
    const scripts = JSON.parse(await prepare({ files: job.files }, 15000));
    add(
      "passed",
      "Pinned source checked. Dependency install scripts disabled. Docker network detached.",
    );
    const checks = [
      ["lint", scripts.lint ? ["npm", "run", "lint"] : null],
      [
        "types",
        scripts.types
          ? ["npm", "run", scripts.types]
          : scripts.tsconfig
            ? ["node", "node_modules/typescript/bin/tsc", "--noEmit"]
            : null,
      ],
      ["test", scripts.test ? ["npm", "test"] : null],
      ["build", ["npm", "run", "build"]],
    ];
    for (const [key, args] of checks) {
      started = Date.now();
      step = key;
      await progress(key, [...results]);
      if (!args) {
        add("skipped", "No matching project script or configuration.");
        continue;
      }
      try {
        await exec(
          ["exec", "--workdir", "/work/app", name, ...args],
          "",
          90000,
        );
        add("passed", args.join(" ") + " exited successfully.");
      } catch (e) {
        add("failed", e.message);
        if (e.message.includes("Time limit")) break;
      }
    }
  } catch (e) {
    add("failed", e.message.includes("ARCHIVE_UNAVAILABLE")
      ? "GitHub source download failed on the host and in Docker. No project scripts ran. Check access to codeload.github.com on port 443 and retry. " + e.message.slice(-180)
      : e.message);
  } finally {
    await exec(["rm", "-f", name]).catch(() => {});
  }
  return results;
}

// Each pass starts from a clean, pinned archive in its own container.
export async function compareChecks(
  job,
  progress = async () => {},
  exec = docker,
  loadArchive = exec === docker ? getArchive : undefined,
) {
  if (loadArchive) {
    await progress({phase:"baseline",step:"setup",baseline:[],checks:[]});
    const archive = await loadArchive(job);
    job = {...job,archive};
  }
  const baseline = await runChecks({ ...job, files: [] }, exec, (step, done) =>
    progress({ phase: "baseline", step, baseline: done, checks: [] }),
  );
  if (baseline[0]?.state !== "passed") return { baseline, checks: [] };
  const checks = await runChecks(job, exec, (step, done) =>
    progress({ phase: "proposal", step, baseline, checks: done }),
  );
  return { baseline, checks };
}
