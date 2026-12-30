import test from "node:test";
import assert from "node:assert/strict";
import { ESLint } from "eslint";
import ts from "typescript";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { digest } from "@devpilot/core";
import { repairProposal } from "../../apps/api/src/repairs.js";
import { buildChange } from "../../apps/api/src/pulls.js";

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
const original = [
  'import { useState } from "react";',
  "",
  "import {",
  ...names.map((n) => "  " + n + ","),
  '} from "recharts";',
  "export default function App({response}) {",
  ...Array(17).fill(""),
  "  const [analytics, setAnalytics] = useState([]);",
  "  const update = () => setAnalytics(response.data.analytics);",
  "  return <button onClick={update}>Dashboard</button>;",
  "}",
].join("\n");
const engine = new ESLint({
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ["**/*.jsx"],
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      rules: { "no-unused-vars": "error" },
    },
  ],
});
async function lint(text) {
  const result = await engine.lintText(text, { filePath: "src/App.jsx" });
  const output = (await engine.loadFormatter("stylish")).format(result);
  return {
    errors: result[0].errorCount,
    detail: output.replace(result[0].filePath, "/work/app/src/App.jsx"),
  };
}
// Only execute this fixed local fixture. No user-supplied files or model output.
function render(text) {
  const code = ts.transpileModule(text, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const out = {},
    local = createRequire(import.meta.url);
  new Function("require", "exports", code)(
    (id) => (id === "recharts" ? {} : local(id)),
    out,
  );
  return renderToStaticMarkup(React.createElement(out.default));
}
for (const end of ["\n", "\r\n"])
  test(
    "dashboard lint, repair, render and line endings " + JSON.stringify(end),
    async () => {
      const file = {
        path: "src/App.jsx",
        id: "fixture",
        content: original.replaceAll("\n", end),
      };
      const edit = {
        path: file.path,
        first: 33,
        last: 33,
        before: original.split("\n")[32],
        originalHash: digest(original),
        replacement:
          "  return <button onClick={update}>API Guard subtitle</button>;",
      };
      const content = buildChange(file, edit);
      const base = await lint(file.content),
        proposal = await lint(content);
      assert.equal(base.errors, 9);
      assert.equal(proposal.errors, 9);
      assert.equal(proposal.detail, base.detail);
      const [revision] = await repairProposal({
        files: [{ file, content }],
        list: [{ fileId: file.id, edit }],
        report: {
          checks: [{ name: "lint", state: "failed", detail: proposal.detail }],
        },
        method: "local",
        buildChange,
      });
      const fixed = buildChange(file, revision.edit);
      assert.equal((await lint(fixed)).errors, 0);
      assert.equal(render(fixed), render(content));
      assert.match(render(fixed), /API Guard subtitle/);
      assert.match(fixed, /setAnalytics\(response\.data\.analytics\)/);
      assert.ok(!fixed.includes("eslint-disable"));
      assert.equal(fixed.includes("\r\n"), end === "\r\n");
    },
  );
