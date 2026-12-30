// Test-only transport. The archive is always built here from fixed, trusted files.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { docker, runChecks } from "../scripts/validation/runner.mjs";
const realDocker = process.argv.includes("--docker");
const base = mkdtempSync(join(tmpdir(), "devpilot-smoke-"));
try {
  const origin = join(base, "project");
  mkdirSync(origin);
  const pkg = {
    name: "smoke",
    version: "1.0.0",
    scripts: {
      postinstall: 'node -e "process.exit(1)"',
      lint: "node --check check.cjs",
      typecheck: "node --version",
      test: "node --version",
      build: "node check.cjs",
    },
  };
  const lock = {
    name: pkg.name,
    version: pkg.version,
    requires: true,
    lockfileVersion: 3,
    packages: { "": { name: pkg.name, version: pkg.version } },
  };
  writeFileSync(join(origin, "package.json"), JSON.stringify(pkg));
  writeFileSync(join(origin, "package-lock.json"), JSON.stringify(lock));
  writeFileSync(join(origin, "value.txt"), "original");
  writeFileSync(
    join(origin, "check.cjs"),
    'require("node:assert/strict").equal(require("node:fs").readFileSync("value.txt","utf8"),"updated ✓")',
  );
  const bytes = execFileSync("tar", [
    "-czf",
    "-",
    "-C",
    base,
    "project",
  ]).toString("base64");
  for (const valid of [true, false]) {
    const work = mkdtempSync(join(base, "trial-"));
    const exec = async (args, input, timeout) => {
      if (args.includes("--input-type=module")) {
        const src =
          'globalThis.fetch=async()=>new Response(Buffer.from("' +
          bytes +
          '","base64"));\n' +
          args.at(-1);
        if (realDocker)
          return docker([...args.slice(0, -1), src], input, timeout);
        return execFileSync(
          process.execPath,
          ["--input-type=module", "-e", src.replaceAll("/work/", work + "/")],
          { input, timeout, encoding: "utf8", cwd: work },
        );
      }
      if (realDocker) return docker(args, input, timeout);
      if (args[0] === "inspect") return "{}";
      if (args[0] === "exec") {
        assert.equal(args[4], "npm");
        return execFileSync("npm", args.slice(5), {
          cwd: join(work, "app"),
          encoding: "utf8",
          timeout,
          stdio: "pipe",
        });
      }
      return "";
    };
    const checks = await runChecks(
      {
        repo: "fixture/example",
        ...(valid ? {archive:bytes} : {}),
        snapshot: "b".repeat(40),
        files: [
          {
            path: "value.txt",
            before: createHash("sha256").update("original").digest("hex"),
            content: valid ? "updated ✓" : "wrong",
          },
        ],
      },
      exec,
    );
    assert.deepEqual(
      checks.map((c) => c.state),
      ["passed", "passed", "passed", "passed", valid ? "passed" : "failed"],
      JSON.stringify(checks),
    );
    console.log(
      "PASS fixture",
      valid ? "valid change built" : "incorrect change failed build",
      realDocker ? "Docker" : "simulated Docker transport",
    );
  }
} finally {
  rmSync(base, { recursive: true, force: true });
}
