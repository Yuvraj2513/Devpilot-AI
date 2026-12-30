import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unifiedPatch } from "../apps/api/src/bundles.js";
test("git apply accepts a combined patch with CRLF, trailing context and missing EOF newline", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "dp-patch-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const files = [
    ["App.jsx", "const n = 1;\n", "const n = 2;\n"],
    ["App.css", "a {\r\n color:red;\r\n}", "a {\r\n color:blue;\r\n}"],
    [
      "test.ts",
      "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n",
      "a\nb\nc\nd\ne\nf\nx\ng\nh\ni\nj\n",
    ],
  ];
  const input = files
    .map(([path, old, next]) => {
      writeFileSync(join(cwd, path), old);
      return unifiedPatch(path, old, next);
    })
    .join("");
  execFileSync("git", ["apply", "--check", "-"], { cwd, input });
  execFileSync("git", ["apply", "-"], { cwd, input });
  for (const [name, , next] of files)
    assert.equal(readFileSync(join(cwd, name), "utf8"), next);
});
