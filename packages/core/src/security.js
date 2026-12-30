import {
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
const scrypt = promisify(scryptCb);
export const digest = (v) => createHash("sha256").update(v).digest("hex");
export const token = () => randomBytes(32).toString("base64url");
export async function hashPassword(p) {
  const salt = randomBytes(16).toString("hex");
  const key = await scrypt(p, salt, 64);
  return `${salt}:${key.toString("hex")}`;
}
export async function verifyPassword(p, h) {
  try {
    const [salt, hash] = h.split(":");
    const key = await scrypt(p, salt, 64);
    return timingSafeEqual(key, Buffer.from(hash, "hex"));
  } catch {
    return false;
  }
}
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function parseRepo(input) {
  let u;
  try {
    u = new URL(input);
  } catch {
    throw new ApiError(
      400,
      "INVALID_REPO",
      "Enter a valid https://github.com/owner/repository URL.",
    );
  }
  const m = u.pathname.match(
    /^\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})\/?$/,
  );
  if (
    u.protocol !== "https:" ||
    u.hostname !== "github.com" ||
    u.port ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !m ||
    m[2] === "." ||
    m[2] === ".."
  )
    throw new ApiError(
      400,
      "INVALID_REPO",
      "Only public GitHub repository URLs are supported.",
    );
  const owner = m[1],
    name = m[2].replace(/\.git$/, "");
  if (!name)
    throw new ApiError(400, "INVALID_REPO", "Repository name is required.");
  return {
    owner,
    name,
    sourceUrl: `https://github.com/${owner.toLowerCase()}/${name.toLowerCase()}`,
  };
}
export function eligible(p, size) {
  return (
    size <= 100_000 &&
    !/(^|\/)(node_modules|dist|build|vendor|coverage|\.git|\.github|\.next|\.venv)(\/|$)/i.test(
      p,
    ) &&
    !/(^|\/)(\.env[^/]*|\.npmrc|\.gitconfig|id_rsa|[^/]*(?:secret|credential|private[_-]?key)[^/]*)$/i.test(
      p,
    ) &&
    /\.(?:[cm]?[jt]sx?|py|go|java|rs|cpp|c|h|md|json|css|html|sql|ya?ml)$/i.test(
      p,
    ) &&
    !/(lock\.json|package-lock\.json|\.min\.js)$/i.test(p)
  );
}
export function possibleSecret(s) {
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AIza[\w-]{35}|AQ\.[\w-]{30,}|sk-[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16})\b|(?:password|api[_-]?key|token|secret)\s*[:=]\s*['"][^'"\n]{12,}['"]/i.test(
    s,
  );
}
