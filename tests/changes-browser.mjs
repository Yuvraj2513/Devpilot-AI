import { githubFixture, fakeToken } from "./github-fixture.js";
// Isolated browser exercise. Ports 4000 and 4818 must be free. No external calls.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalStore } from "@devpilot/core";
import { createApp } from "../apps/api/src/app.js";
import { bridge, openClone } from "../scripts/git-bridge.mjs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "dp-ui-"));
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
process.env.GIT_ALLOW_PROTOCOL = "file";
const store = new LocalStore(null);
const origin = "http://localhost:4000";
const code = randomUUID();
const cfg = {
  aiMode: "gemini",
  geminiKey: "mock",
  githubApp: {
    clientId: "test-client",
    slug: "fixture",
    clientSecret: "test-only",
    key: "f".repeat(64),
  },
  origin,
  jwtSecret: randomUUID(),
};
const failures = [];
let server, helper, browser, page;
try {
  const content =
    "export const title = 'Hello';\nimport { LineChart } from 'recharts';\n";
  git("init", "-q", "-b", "main");
  git("config", "user.name", "UI Fixture");
  git("config", "user.email", "ui@example.invalid");
  git("remote", "add", "origin", "https://github.com/fixture/browser.git");
  await fs.writeFile(path.join(root, "App.jsx"), content);
  git("add", "App.jsx");
  git("commit", "-qm", "initial");
  const commitSha = git("rev-parse", "HEAD");
  helper = bridge(await openClone(root), code).listen(4818, "127.0.0.1");
  await once(helper, "listening");
  server = createApp({ store, cfg, runnerSecret: code }).listen(
    4000,
    "127.0.0.1",
  );
  await once(server, "listening");
  const github = githubFixture(commitSha, content);
  globalThis.fetch = async (url, options) => {
    if (url.startsWith("https://api.github.com/"))
      return github.fetch(url, options);
    assert.ok(url.startsWith("https://generativelanguage.googleapis.com/"));
    const data = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
    const output = data.sources
      ? {
          edits: [
            {
              path: "App.jsx",
              first: 1,
              last: 1,
              replacement: "export const title = 'Updated';",
            },
            {
              path: "App.css",
              first: 1,
              last: 1,
              replacement: "h1 { color: teal; }",
            },
          ],
        }
      : data.excerpt
        ? { first: 1, last: 1, replacement: "export const title = 'Welcome';" }
        : { answer: "Use a clear greeting.", citations: [data.context[0].id] };
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(output) }] },
        },
      ],
    });
  };
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  page = await browser.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => failures.push(e.message));
  page.on("dialog", (d) => {
    failures.push("Unexpected dialog");
    void d.dismiss();
  });
  const reg = await page.request.post(origin + "/api/v1/auth/register", {
    headers: { "X-DevPilot-Request": "1" },
    data: { email: "local@example.invalid", password: randomUUID() },
  });
  const { id: ownerId } = await reg.json();
  const repo = await store.insert("repositories", {
    ownerId,
    githubOwner: "fixture",
    githubName: "browser",
    sourceUrl: "https://github.com/fixture/browser",
    commitSha,
    status: "ready",
    branch: "main",
    fileCount: 1,
  });
  await store.insert("files", {
    ownerId,
    repoId: repo.id,
    path: "App.jsx",
    content,
    lineCount: 2,
    commitSha,
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const allow = page.getByLabel(/Allow Gemini/);
  async function runChecks(mode = "pass") {
    const runner = async (route, data = {}) => {
      const result = await page.request.post(
        origin + "/api/v1/runner/" + route,
        {
          headers: {
            Authorization: "Bearer " + code,
            "X-DevPilot-Request": "1",
          },
          data:
            route === "claim"
              ? { protocol: 2 }
              : route === "result"
                ? { baseline: data.checks, ...data }
                : data,
        },
      );
      assert.ok(result.ok());
      return result.json();
    };
    if (mode !== "retry") await runner("claim");
    if (mode !== "retry") {
      await button("Check changes").waitFor();
      assert.equal(
        await page
          .locator(".checks-panel input[type=checkbox]:visible")
          .count(),
        0,
      );
      assert.equal(await page.locator(".compare-grid:visible").count(), 0);
      assert.equal(await button("Create draft PR").count(), 0);
      await button("Check changes").click();
    }
    await page.locator('.check-status[data-state="queued"]').waitFor();
    const { job } = await runner("claim");
    assert.ok(job);
    const checks = ["setup", "lint", "types", "test", "build"].map((name) => ({
      name,
      state: name === "types" ? "skipped" : "passed",
      duration: 250,
      detail: "fixture",
    }));
    const baseline = structuredClone(checks);
    if (mode !== "pass") {
      baseline[1] = {
        name: "lint",
        state: "failed",
        duration: 1120,
        detail:
          "/work/app/App.jsx\n  2:10  error  'LineChart' is defined but never used  no-unused-vars",
      };
      await runner("progress", {
        id: job.id,
        phase: "proposal",
        step: "lint",
        baseline,
        checks: checks.slice(0, 1),
      });
      if (mode === "fail") {
        await page.getByText(/Checking proposal/).waitFor();
        checks[1] = baseline[1];
      }
    }
    await runner("result", { id: job.id, baseline, checks });
    if (mode === "fail") {
      await page.getByText("Review fix", { exact: true }).waitFor();
      assert.equal(await button("Apply fix & re-run").count(), 0);
      assert.equal(await button("Prepare draft PR").count(), 0);
      assert.equal(await page.locator(".compare-grid:visible").count(), 0);
      if (process.env.FAIL_PATH)
        await page.screenshot({ path: process.env.FAIL_PATH, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= 392),
        "Checks mobile overflow",
      );
      await page.setViewportSize({ width: 1360, height: 910 });
      assert.equal(await button("Create draft PR").count(), 0);
      await page.getByText("Technical details", { exact: true }).click();
      await page.getByText("Same lint output").waitFor();
      await page.getByText("Technical details", { exact: true }).click();
      await page.getByText("Optional Gemini repair").click();
      assert.ok(await button("Suggest fix with Gemini").isDisabled());
      await page.getByText("Review fix", { exact: true }).click();
      await button("Apply fix & re-run").click();
      await page.getByText(/Correction 1/).waitFor();
      assert.equal(await button("Create draft PR").count(), 0);
      await runChecks("retry");
      await page.getByText("Technical details", { exact: true }).click();
      await page.getByText("Now passing").waitFor();
      return;
    }
    await page.locator('.check-status[data-state="passed"]').waitFor();
    if (process.env.VALIDATION_PATH)
      await page.screenshot({
        path: process.env.VALIDATION_PATH,
        fullPage: true,
      });
  }
  await page.goto(origin);
  await button("Link GitHub").waitFor();
  await page.locator(".repo-card").click();
  await button("Sync latest").waitFor();
  assert.equal(await page.getByLabel(/Sync on open/).isChecked(), false);
  assert.ok(await button("Run review").isDisabled());
  await allow.check();
  await page.reload();
  await page.locator(".repo-card").click();
  assert.ok(await allow.isChecked());
  await button("Repository assistant").click();
  const input = page.getByLabel("Ask a repository question");
  const first = "App.jsx:1-1 Improve the title text";
  const second = "App.jsx:1-1 Suggest another title";
  const messages = "**/api/v1/conversations/*/messages";
  await input.fill(first);
  await button("Send question").waitFor();
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Send question"]').disabled,
  );
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  let sends = 0;
  await page.route(messages, async (route) => {
    sends++;
    await hold;
    await route.continue();
  });
  await input.press("Enter");
  await page.getByText("You · Sending…").waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(
    await page.locator(".message.user .message-body").innerText(),
    first,
  );
  await input.fill(second);
  await input.press("Enter");
  assert.ok(await button("Send question").isDisabled());
  release();
  await page.locator(".prepare").first().waitFor();
  assert.equal(sends, 1);
  assert.equal(await input.inputValue(), second);
  await page.unroute(messages);
  await button("Send question").click();
  await page.locator(".prepare").nth(1).waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(await page.locator(".message.user").count(), 2);
  await page.route(messages, (route) =>
    route.fulfill({ status: 429, json: { message: "Quota test" } }),
  );
  await input.fill("Retry this question");
  await input.press("Enter");
  await page.getByText(/Send failed/).waitFor();
  assert.equal(await input.inputValue(), "Retry this question");
  await page.unroute(messages);
  await input.fill("");
  await page.locator(".prepare").first().click();
  await page.locator(".added").waitFor();
  await button("Review for draft PR").click();
  await page.getByLabel("GitHub token").fill(fakeToken);
  await button("Connect GitHub").click();
  await runChecks();
  await button("Prepare draft PR").waitFor();
  assert.equal(await button("Create draft PR").count(), 0);
  await button("Prepare draft PR").click();
  await page.locator(".confirm14").getByText("Cancel").click();
  assert.equal(github.prs.length, 0);
  // Simulate a previous DevPilot PR from another proposal.
  github.trees.push([{path:"App.jsx",content:"export const title = 'Welcome';\nimport { LineChart } from 'recharts';\n"}]);
  github.prs.push({number:1,state:"open",base:{ref:"main"},head:{ref:"devpilot/previous",sha:"1".repeat(40),repo:{full_name:"fixture/browser"}}});
  await button("Prepare draft PR").click();
  await button("Create draft PR").click();
  const link=page.getByRole("link",{name:"View existing PR"});
  await link.waitFor();
  assert.equal(await link.getAttribute("href"),"https://github.com/fixture/browser/pull/1");
  assert.equal(github.commits,0);
  assert.equal(github.refs.length,0);
  github.prs.pop(); github.trees.pop();
  await button("I closed it on GitHub").click();
  console.log("PASS duplicate PR shows existing GitHub link without writing a branch");
  await button("Prepare draft PR").click();
  await button("Create draft PR").click();
  await button("Refresh PR status").waitFor();
  assert.equal(github.prs.length, 1);
  await button("Disconnect").click();
  await button("Connect GitHub").waitFor();
  await page.getByRole("button", { name: /^Changes/ }).click();
  await page.getByLabel("Local pairing code").fill(code);
  await button("Verify change").click();
  await button("Apply to local branch").click();
  const push = button("Commit & push branch");
  await push.waitFor();
  assert.ok(await push.isDisabled());
  await page.getByLabel(/I reviewed the diff/).check();
  assert.ok(await push.isEnabled());
  assert.ok(git("branch", "--show-current").startsWith("devpilot/"));
  assert.equal(git("rev-parse", "HEAD"), commitSha);
  assert.ok(
    (await fs.readFile(path.join(root, "App.jsx"), "utf8")).includes("Welcome"),
  );
  assert.ok(
    !(await page.evaluate(
      (value) => JSON.stringify(localStorage).includes(value),
      code,
    )),
  );
  await allow.uncheck();
  await button("Repository assistant").click();
  await page.getByLabel("Ask a repository question").fill("Test after revoke");
  assert.ok(await button("Send question").isDisabled());
  github.css = "h1 { color: red; }\n";
  await store.insert("files", {
    ownerId,
    repoId: repo.id,
    path: "App.css",
    content: github.css,
    size: github.css.length,
    lineCount: 2,
    commitSha,
  });
  await page.reload();
  await page.locator(".repo-card").click();
  assert.ok(!(await allow.isChecked()));
  await button("Repository assistant").click();
  await button("Enable Gemini").click();
  assert.ok(await allow.isChecked());
  await button("Changes").click();
  await page.getByLabel("Select App.jsx").check();
  await page.getByLabel("Select App.css").check();
  await page
    .getByLabel("Change instruction")
    .fill("Update the heading and its color.");
  assert.ok(await button("Prepare change set").isDisabled());
  await page.getByLabel(/Share the instruction/).check();
  if (process.env.STUDIO_PATH)
    await page.screenshot({ path: process.env.STUDIO_PATH, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= 392),
    "Studio mobile overflow",
  );
  await button("Prepare change set").click();
  await page.getByLabel("Include App.css").waitFor();
  assert.equal(await page.locator(".file-edit").count(), 2);
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= 392),
    "Pull requests mobile overflow",
  );
  await page.setViewportSize({ width: 1360, height: 910 });
  await page.getByLabel("Include App.css").uncheck();
  const wait = page.waitForEvent("download");
  await button("Download patch").click();
  const patch = await fs.readFile(await (await wait).path(), "utf8");
  assert.ok(patch.includes("App.jsx") && !patch.includes("App.css"));
  await page.getByLabel("GitHub token").fill(fakeToken);
  await button("Connect GitHub").click();
  await runChecks();
  await button("Prepare draft PR").click();
  await page.getByLabel("Include App.css").check();
  assert.equal(await button("Create draft PR").count(), 0);
  await runChecks("fail");
  await button("Prepare draft PR").click();
  await button("Create draft PR").click();
  await button("Refresh PR status").waitFor();
  assert.equal(github.prs.length, 2);
  await page.getByText("CI · success", { exact: false }).waitFor();
  assert.equal(github.trees.at(-1).length, 2);
  assert.equal(
    github.trees.at(-1).find((e) => e.path === "App.jsx").content,
    "export const title = 'Updated';\nimport 'recharts';\n",
  );
  console.log(
    "PASS live progress, baseline lint failure, mobile report, local fix, reviewed re-run, exact publication",
  );
  console.log(
    "PASS multi-file consent, mobile preview, patch, selection approval and draft",
  );
  assert.deepEqual(failures, []);
  console.log(
    "PASS saved consent, Enter and click clear, draft preservation, duplicate guard, failure recovery, proposal, simulated GitHub verification and draft PR, local verification, apply, push approval gate and revoke",
  );
} catch (e) {
  console.error(
    failures,
    await page
      ?.locator("body")
      .innerText()
      .catch(() => ""),
  );
  throw e;
} finally {
  await browser?.close();
  server?.close();
  helper?.close();
  await fs.rm(root, { recursive: true, force: true });
}
