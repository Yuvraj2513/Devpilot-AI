// Copied to a temporary container via node -e. No DevPilot secrets or host mounts.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = "/work/app";
let input = "";
process.stdin.setEncoding("utf8");
for await (const data of process.stdin) input += data;
const plan = JSON.parse(input);
function ensure(ok, message) {
  if (!ok) throw Error(message);
}
function inspect(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    ensure(
      entry.isFile() || entry.isDirectory(),
      "Unsupported archive entry. Symlinks are not accepted.",
    );
    ensure(
      ![".npmrc", "node_modules", ".git"].includes(entry.name),
      "Remove .npmrc, tracked node_modules or Git metadata first.",
    );
    if (entry.isDirectory()) inspect(join(dir, entry.name));
  }
}
function read(name) {
  const file = join(root, name);
  ensure(
    fs.existsSync(file) && fs.statSync(file).size < 8000000,
    "Root " + name + " is required (under 8 MB).",
  );
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function verifyVersions(deps) {
  for (const [name, v] of Object.entries(deps || {})) {
    ensure(
      /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name) &&
        typeof v === "string" &&
        (!/[:/\\@]/.test(v) ||
          /^npm:(@[a-z0-9._-]+\/)?[a-z0-9._-]+@[a-z0-9.+~^*<>= |_-]+$/i.test(
            v,
          )),
      "Only npm registry versions supported. No workspace, file or URL dependencies.",
    );
  }
}
if (plan.repo) {
  ensure(
    /^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(plan.repo) &&
      /^[a-f0-9]{40}$/.test(plan.snapshot),
    "Invalid snapshot",
  );
  if (plan.archive) {
    const data = Buffer.from(plan.archive, "base64");
    ensure(data.length <= 24000000 && data[0] === 31 && data[1] === 139, "Invalid GitHub archive.");
    fs.writeFileSync("/work/repo.tar.gz", data);
  } else {
    try {
      const url =
        "https://codeload.github.com/" + plan.repo + "/tar.gz/" + plan.snapshot;
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(60000),
      });
      ensure(
        response.ok,
        "GitHub archive unavailable (" +
          response.status +
          "). Check public access and Docker network.",
      );
      let bytes = 0;
      await pipeline(
        Readable.fromWeb(response.body),
        async function* (source) {
          for await (const part of source) {
            bytes += part.length;
            ensure(bytes <= 24000000, "Archive exceeds 24 MB.");
            yield part;
          }
        },
        fs.createWriteStream("/work/repo.tar.gz"),
      );
    } catch (error) {
      console.error("ARCHIVE_UNAVAILABLE",error.cause?.code || error.message);
      process.exit(1);
    }
  }
  fs.mkdirSync(root);
  execFileSync(
    "tar",
    [
      "-xzf",
      "/work/repo.tar.gz",
      "--strip-components=1",
      "--no-same-owner",
      "--no-same-permissions",
      "-C",
      root,
    ],
    { timeout: 30000 },
  );
  fs.unlinkSync("/work/repo.tar.gz");
  inspect(root);
  const pkg = read("package.json"),
    lock = read("package-lock.json");
  ensure(
    !pkg.workspaces &&
      [2, 3].includes(lock.lockfileVersion) &&
      lock.packages?.[""],
    "Use a single npm project with a v2 or v3 package-lock.json.",
  );
  ensure(
    typeof pkg.scripts?.build === "string" && pkg.scripts.build.trim(),
    "Add a build script to package.json before running checks.",
  );
  for (const item of [pkg, ...Object.values(lock.packages)]) {
    for (const group of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ])
      verifyVersions(item[group]);
  }
  for (const [path, item] of Object.entries(lock.packages)) {
    if (!path) continue;
    ensure(
      path.startsWith("node_modules/") &&
        !path.includes("..") &&
        !path.includes("\\") &&
        !item.link &&
        /^https:\/\/registry\.npmjs\.org\/[a-zA-Z0-9@._+%\/-]+\.tgz$/.test(
          item.resolved,
        ) &&
        /^sha(256|384|512)-/.test(item.integrity),
      "Expected a complete lockfile with integrity checks and npm registry packages only.",
    );
  }
  fs.mkdirSync("/work/install");
  // Perform dependency installation away from repository config and source.
  const safe = { name: "devpilot-check", version: "1.0.0" };
  for (const k of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
    "peerDependenciesMeta",
    "overrides",
  ])
    if (pkg[k]) safe[k] = pkg[k];
  ensure(
    !/https?:|git:|git\+|file:|ssh:|github:/.test(JSON.stringify(safe)),
    "External package sources are not supported.",
  );
  fs.writeFileSync("/work/install/package.json", JSON.stringify(safe));
  fs.writeFileSync(
    "/work/install/package-lock.json",
    JSON.stringify({
      name: safe.name,
      version: safe.version,
      lockfileVersion: 3,
      packages: lock.packages,
    }),
  );
  execFileSync(
    "npm",
    [
      "ci",
      "--ignore-scripts",
      "--include=dev",
      "--no-audit",
      "--no-fund",
      "--fetch-retries=1",
      "--registry=https://registry.npmjs.org/",
    ],
    { cwd: "/work/install", stdio: "inherit", timeout: 170000 },
  );
  if (fs.existsSync("/work/install/node_modules"))
    fs.renameSync("/work/install/node_modules", root + "/node_modules");
} else {
  const pkg = read("package.json");
  for (const { path, before, content } of plan.files) {
    ensure(
      path
        .split("/")
        .every(
          (s) =>
            /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(s) && s !== "node_modules",
        ),
      "Invalid path.",
    );
    const dest = join(root, path);
    ensure(
      fs.realpathSync(dest) === dest &&
        createHash("sha256").update(fs.readFileSync(dest)).digest("hex") ===
          before,
      "Archive content mismatch. Sync and prepare a new proposal.",
    );
    fs.writeFileSync(dest, content);
  }
  const scripts = Object.keys(pkg.scripts || {}).filter((k) =>
    pkg.scripts[k]?.trim(),
  );
  const types =
    ["typecheck", "type-check", "check:types"].find((s) =>
      scripts.includes(s),
    ) || null;
  console.log(
    JSON.stringify({
      lint: scripts.includes("lint"),
      test: scripts.includes("test"),
      types,
      tsconfig: fs.existsSync(root + "/tsconfig.json"),
    }),
  );
}
