import { test } from "node:test";
import assert from "node:assert/strict";
import { runChecks } from "../scripts/validation/runner.mjs";
import { workflowSummary } from "../apps/api/src/validation.js";
const job = { repo: "fixture/browser", snapshot: "f".repeat(40), files: [] };
async function simulate(opts = {}) {
  const commands = [];
  const checks = await runChecks(job, async (args, input) => {
    commands.push(args);
    if (args[0] === "inspect") return opts.connected ? '{"bridge":{}}' : "{}";
    if (input?.includes('"files"')) return JSON.stringify(opts.scripts || {});
    if (args.at(-1) === opts.fail) throw Error("nonzero status");
    return "";
  });
  return { checks, commands };
}
test("runner caps CPU, memory and pids, uses no host mounts, disconnects before running scripts and cleans up", async () => {
  const { checks, commands } = await simulate({
    scripts: { lint: true, test: true, types: "typecheck" },
    fail: "test",
  });
  const start = commands[0];
  for (const flag of [
    "--memory=1536m",
    "--read-only",
    "--cpus=1",
    "--pids-limit=128",
    "--cap-drop=ALL",
  ])
    assert.ok(start.includes(flag));
  assert.ok(
    !start.some(
      (a) =>
        a.includes("docker.sock") || a.includes("mount") || a.includes(".env"),
    ),
  );
  assert.ok(
    commands.findIndex((c) => c[0] === "inspect") <
      commands.findIndex((c) => c.at(-1) === "lint"),
  );
  assert.deepEqual(
    checks.map((c) => c.state),
    ["passed", "passed", "passed", "failed", "passed"],
  );
  assert.equal(commands.at(-1)[0], "rm");
});
test("network isolation failure blocks all scripts and removes container", async () => {
  const { checks, commands } = await simulate({ connected: true });
  assert.equal(checks[0].state, "failed");
  assert.equal(checks.length, 1);
  assert.equal(commands.at(-1)[0], "rm");
});
test("missing optional checks are marked skipped and build still runs", async () => {
  const { checks } = await simulate({ fail: "build" });
  assert.deepEqual(
    checks.map((c) => c.state),
    ["passed", "skipped", "skipped", "skipped", "failed"],
  );
});
test("GitHub Actions scope is the PR head and missing permission never becomes a pass", async () => {
  const sha = "f".repeat(40);
  const result = await workflowSummary(async (p) => {
    assert.ok(p.includes("head_sha=" + sha));
    return {
      workflow_runs: [
        { id: 1, head_sha: sha, status: "queued" },
        { id: 2, head_sha: "different" },
      ],
    };
  }, sha);
  assert.deepEqual(result.runs, [{ id: 1, name: "Workflow", state: "queued" }]);
  assert.equal(
    (
      await workflowSummary(async () => {
        throw Error();
      }, sha)
    ).available,
    false,
  );
});

import { compareChecks } from "../scripts/validation/runner.mjs";
import { compareStep } from "../apps/api/src/comparison.js";
import { localLintFix } from "../apps/api/src/repairs.js";
import { applyEdit } from "../packages/core/src/changes.js";
test("two isolated passes on the same commit, with edits only in the second one and live progress", async () => {
  const containers = [],
    prepared = [],
    progress = [];
  const files = [{ path: "App.jsx", before: "a", content: "proposed" }];
  const result = await compareChecks(
    { ...job, files },
    async (p) => progress.push(p),
    async (args, input) => {
      if (args[0] === "run") containers.push(args[args.indexOf("--name") + 1]);
      if (args[0] === "inspect") return "{}";
      if (input) {
        prepared.push(JSON.parse(input));
        return JSON.stringify({ lint: true });
      }
      if (args.at(-1) === "lint" && containers.length === 1)
        throw Error("baseline lint");
      return "";
    },
  );
  assert.equal(new Set(containers).size, 2);
  assert.deepEqual(prepared, [
    { repo: job.repo, snapshot: job.snapshot },
    { files: [] },
    { repo: job.repo, snapshot: job.snapshot },
    { files },
  ]);
  assert.equal(result.baseline[1].state, "failed");
  assert.equal(result.checks[1].state, "passed");
  assert.equal(progress.length, 10);
  assert.equal(progress[5].baseline.length, 5);
  assert.equal(progress[9].checks.length, 4);
});
test("baseline setup failure blocks the second container", async () => {
  const { baseline, checks } = await compareChecks(
    job,
    async () => {},
    async () => {
      throw Error("no Docker");
    },
  );
  assert.equal(baseline[0].state, "failed");
  assert.equal(checks.length, 0);
});
test("comparison distinguishes different failures and never infers an identical bug from two exit codes", () => {
  const failed = {
    name: "lint",
    state: "failed",
    detail: "/work/app/App.jsx\n  3:1  error  unused",
  };
  assert.equal(compareStep(failed, failed), "Same lint output");
  assert.match(
    compareStep(failed, { ...failed, detail: "other" }),
    /review logs/,
  );
  assert.match(
    compareStep({ ...failed, name: "test" }, { ...failed, name: "test" }),
    /review logs/,
  );
  assert.equal(compareStep(failed, { state: "passed" }), "Now passing");
  assert.equal(
    compareStep({ state: "passed" }, { state: "skipped" }),
    "Missing check",
  );
});
test("dashboard local repair preserves the setter, existing chart references and unrelated edits", () => {
  const path = "src/App.jsx";
  const names = [
    "ResponsiveContainer",
    "LineChart",
    "Line",
    "XAxis",
    "YAxis",
    "CartesianGrid",
    "Tooltip",
    "Legend",
  ];
  const source = [
    'import { useState } from "react";',
    "",
    "import {",
    ...names.map((n) => "  " + n + ","),
    '} from "recharts";',
    "export default function App() {",
    ...Array(17).fill(""),
    "  const [analytics, setAnalytics] = useState([]);",
    "  return <button onClick={() => setAnalytics([])}>Subtitle</button>;",
    "}",
  ].join("\n");
  const log = [
    "/work/app/" + path,
    ...names.map(
      (n, i) =>
        i +
        4 +
        ":3 error '" +
        n +
        "' is defined but never used  no-unused-vars",
    ),
    "31:10  error  'analytics' is assigned a value but never used  no-unused-vars",
  ].join("\n");
  const fixes = localLintFix(path, source, log);
  assert.equal(fixes.length, 2);
  const result = fixes
    .sort((a, b) => b.first - a.first)
    .reduce((str, fix) => applyEdit(str, fix).next, source);
  assert.ok(
    result.includes("const [, setAnalytics] = useState([])") &&
      result.includes('import "recharts";') &&
      result.includes("Subtitle"),
  );
  assert.equal(localLintFix("other.jsx", source, log).length, 0);
  const partial = localLintFix(
    path,
    source.replace("Subtitle", "<LineChart/>"),
    log,
  );
  assert.match(partial[0].replacement, /LineChart/);
  assert.equal(localLintFix(path, result, log).length, 0);
});

import { getArchive } from "../scripts/validation/archive.mjs";
test("archive retry uses IPv4 and the exact snapshot, then uses Docker on network failure", async () => {
  const calls = [];
  const packed = Buffer.from([31, 139, 1]);
  const result = await getArchive(
    job,
    async (url, family) => {
      calls.push(family);
      assert.equal(
        url,
        "https://codeload.github.com/fixture/browser/tar.gz/" + job.snapshot,
      );
      if (!family) throw Error("UND_ERR_CONNECT_TIMEOUT");
      return packed;
    },
    async () => {},
  );
  assert.deepEqual(calls, [0, 4]);
  assert.equal(result, packed.toString("base64"));
  assert.equal(
    await getArchive(
      job,
      async () => {
        throw Error("timeout");
      },
      async () => {},
    ),
    undefined,
  );
  await assert.rejects(
    getArchive({ ...job, repo: "foo/.." }),
    /Invalid repository/,
  );
});
test("one host archive feeds both Docker passes without credentials", async () => {
  let downloads = 0;
  const inputs = [];
  const { checks } = await compareChecks(
    job,
    async () => {},
    async (args, input) => {
      if (args[0] === "inspect") return "{}";
      if (input) {
        inputs.push(JSON.parse(input));
        return "{}";
      }
      return "";
    },
    async () => {
      downloads++;
      return "sample";
    },
  );
  assert.equal(downloads, 1);
  assert.equal(inputs.filter((x) => x.archive === "sample").length, 2);
  assert.equal(checks[4].state, "passed");
});

test("stale diagnostics never delete real references or introduce a runtime type import", () => {
  const src = "const [analytics, setAnalytics] = useState([]);\n";
  const log =
    "/work/app/App.jsx\n1:8 error 'analytics' is assigned a value but never used no-unused-vars";
  for (const expr of [
    "({analytics})",
    "data[analytics]",
    "analytics.length",
    "<Panel data={analytics}/>",
    "const broken = ",
  ])
    assert.deepEqual(localLintFix("App.jsx", src + expr, log), [], expr);
  assert.equal(
    localLintFix("App.jsx", src + "setAnalytics(response?.data.analytics)", log)
      .length,
    1,
  );
  assert.deepEqual(localLintFix("App.jsx", src, log.replace("1:8", "1:9")), []);
  const imp = 'import { Chart } from "lib";';
  const diag =
    "/work/app/App.jsx\n1:10 error 'Chart' is defined but never used no-unused-vars";
  assert.deepEqual(localLintFix("App.jsx", imp + "\n<Chart />", diag), []);
  assert.deepEqual(
    localLintFix("App.ts", imp, diag.replace(".jsx", ".ts")),
    [],
  );
});
