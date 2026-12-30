// Local, interactive setup. Does not send credentials anywhere or rewrite .env.
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { writeFile, lstat } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function settings(slug, id, secret) {
  const name = slug
    .trim()
    .replace(/^https:\/\/github.com\/apps\//, "")
    .replace(/\/$/, "");
  if (
    !/^[a-z0-9-]{1,100}$/i.test(name) ||
    !/^[a-z0-9._-]{8,100}$/i.test(id.trim()) ||
    !/^[a-z0-9_-]{20,200}$/i.test(secret.trim())
  )
    throw Error(
      "Check the app slug, Client ID and client secret. No settings saved.",
    );
  return [
    "GITHUB_APP_SLUG=" + name,
    "GITHUB_APP_CLIENT_ID=" + id.trim(),
    "GITHUB_APP_CLIENT_SECRET=" + secret.trim(),
    "GITHUB_APP_STORAGE_KEY=" + randomBytes(32).toString("hex"),
    "",
  ].join("\n");
}

async function setup() {
  const file = new URL("../.env.github", import.meta.url);
  if (
    await lstat(file).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    })
  )
    throw Error(
      ".env.github already exists. Keep the storage key. Edit existing settings locally to rotate the client secret.",
    );
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("Use a local interactive terminal.");
  console.log(
    "Optional GitHub App setup. See docs/github-app.md first. Never share the generated .env.github file.",
  );
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: true,
    historySize: 0,
  });
  rl.on("SIGINT", () => {
    rl.close();
    process.exit(1);
  });
  try {
    const slug = await rl.question("GitHub App slug or app URL: ");
    const id = await rl.question("Client ID: ");
    process.stdout.write("Client secret (hidden): ");
    hidden = true;
    const secret = await rl.question("");
    process.stdout.write("\n");
    await writeFile(file, settings(slug, id, secret), {
      mode: 0o600,
      flag: "wx",
    });
    console.log(
      "Saved .env.github. Run docker compose up -d --build and then link GitHub on Overview.",
    );
  } finally {
    rl.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  setup().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
