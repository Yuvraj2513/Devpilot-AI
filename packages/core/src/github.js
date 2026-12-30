import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { ROOT } from "./config.js";
import { eligible, possibleSecret, ApiError } from "./security.js";
const sha = (s) => createHash("sha256").update(s).digest("hex");
export async function importSource(repo, cfg, onProgress = async () => {}) {
  if (repo.demo) {
    const dir = path.join(ROOT, "fixtures/demo-repository");
    const files = [];
    for (const p of (await fs.readdir(dir)).sort()) {
      const content = await fs.readFile(path.join(dir, p), "utf8");
      files.push({ path: p, content, size: Buffer.byteLength(content) });
    }
    return {
      commitSha: sha(files.map((f) => f.content).join("\n")).slice(0, 40),
      branch: "fixture",
      files,
    };
  }
  const request = async (p) => {
    const res = await fetch(`https://api.github.com${p}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "DevPilot-AI",
        ...(cfg.githubToken
          ? { Authorization: `Bearer ${cfg.githubToken}` }
          : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok)
      throw new ApiError(
        502,
        "GITHUB_ERROR",
        `GitHub request failed (${res.status}). Verify visibility or rate limits.`,
      );
    return res.json();
  };
  const base = `/repos/${encodeURIComponent(repo.githubOwner)}/${encodeURIComponent(repo.githubName)}`;
  const metadata = await request(base);
  if (metadata.private)
    throw new ApiError(
      400,
      "PRIVATE_REPO",
      "Private repositories are not supported.",
    );
  const commit = await request(
    `${base}/commits/${encodeURIComponent(metadata.default_branch)}`,
  );
  if (
    !/^[a-f0-9]{40}$/.test(commit.sha) ||
    !/^[a-f0-9]{40}$/.test(commit.commit.tree.sha)
  )
    throw Error("Invalid GitHub commit metadata");
  if (repo.status === "syncing" && commit.sha === repo.commitSha)
    return {
      commitSha: repo.commitSha,
      branch: metadata.default_branch,
      files: [],
    };
  const tree = await request(
    `${base}/git/trees/${commit.commit.tree.sha}?recursive=1`,
  );
  if (tree.truncated)
    throw new ApiError(
      400,
      "REPO_TOO_LARGE",
      "Repository tree is too large for the current importer.",
    );
  const entries = tree.tree
    .filter(
      (f) =>
        f.type === "blob" &&
        f.mode !== "120000" &&
        eligible(f.path, f.size) &&
        /^[a-f0-9]{40}$/.test(f.sha),
    )
    .slice(0, 100);
  const files = [];
  let total = 0;
  for (const [i, e] of entries.entries()) {
    if (total + e.size > 2_000_000) break;
    const blob = await request(`${base}/git/blobs/${e.sha}`);
    if (blob.encoding !== "base64") continue;
    const bytes = Buffer.from(blob.content, "base64");
    if (bytes.length > 100_000 || total + bytes.length > 2_000_000) continue;
    const content = bytes.toString("utf8");
    if (
      content.includes("\0") ||
      content.includes("\uFFFD") ||
      possibleSecret(content)
    )
      continue;
    total += bytes.length;
    files.push({ path: e.path, content, size: bytes.length });
    await onProgress(
      Math.round(10 + (60 * (i + 1)) / Math.max(entries.length, 1)),
    );
  }
  if (!files.length)
    throw new ApiError(400, "NO_FILES", "No eligible source files found.");
  return { commitSha: commit.sha, branch: metadata.default_branch, files };
}
