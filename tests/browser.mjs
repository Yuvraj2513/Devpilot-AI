import { chromium } from "playwright";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "devpilot-browser-"));
const port = 4123;
const base = `http://localhost:${port}`;
const child = spawn(process.execPath, ["apps/api/src/index.js"], {
  env: {
    ...process.env,
    PORT: String(port),
    APP_ORIGIN: base,
    DATA_PATH: path.join(dir, "data.json"),
    AI_MODE: "demo",
    CHAT_DAILY_LIMIT: "1",
    MONGO_URL: "",
    REDIS_URL: "",
    NODE_ENV: "test",
  },
  stdio: "inherit",
});
let browser;
try {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page.getByRole("button", { name: "Create account" }).click();
  await page
    .getByRole("textbox", { name: "Email address" })
    .fill("browser@example.com");
  await page
    .getByLabel("Password", { exact: true })
    .fill("browser-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("heading", { name: "Your repositories" }).waitFor();
  await page
    .getByText(/1 \/ 1/)
    .first()
    .waitFor();
  await page.getByLabel("Use light theme").click();
  await page.reload();
  await page.getByLabel("Use dark theme").waitFor();
  if (process.env.OVERVIEW_PATH)
    await page.screenshot({ path: process.env.OVERVIEW_PATH });
  await page.getByRole("button", { name: "Import repository" }).first().click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Load sample repository" }).click();
  await page
    .getByRole("button", { name: "Run review" })
    .waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Run review" }).click();
  await page
    .getByRole("heading", { name: "Dynamic code evaluation" })
    .waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "high L18–18" }).count();
  await page.getByRole("button", { name: "Repository assistant" }).click();
  await page
    .getByRole("button", { name: "Where is the calculate route?" })
    .click();
  const composer = page.getByLabel("Ask a repository question");
  await composer.press("Shift+Enter");
  assert.ok((await composer.inputValue()).includes("\n"));
  await page.getByRole("button", { name: "Send question" }).click();
  await page
    .getByText(/0 \/ 1/)
    .first()
    .waitFor();
  await composer.fill("Another question?");
  assert.ok(await page.getByLabel("Send question").isDisabled());
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= 392),
    "Mobile chat overflow",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel("Use dark theme").click();
  await page.locator(".message.assistant .message-body").waitFor();
  assert.ok(await page.locator(".citation").count());
  await page.locator(".citation").first().click();
  await page.locator(".code-line.highlight").first().waitFor();
  await page.getByRole("button", { name: "Code review" }).click();
  if (process.env.SCREENSHOT_PATH)
    await page.screenshot({
      path: process.env.SCREENSHOT_PATH,
      fullPage: true,
    });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2,
    ),
    "Mobile page must not horizontally overflow",
  );
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "Overview" }).click();
  await page.getByRole("heading", { name: "Your repositories" }).waitFor();
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= 392),
    "Mobile dashboard overflow",
  );
  if (process.env.MOBILE_PATH)
    await page.screenshot({ path: process.env.MOBILE_PATH, fullPage: true });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: browser signup, import, review, assistant citation navigation, mobile layout and dashboard",
  );
} finally {
  await browser?.close();
  child.kill("SIGTERM");
  await new Promise((r) => child.once("exit", r));
  await fs.rm(dir, { recursive: true, force: true });
}
