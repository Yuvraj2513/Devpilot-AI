import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import path from "node:path";
export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
dotenv.config({ path: path.join(ROOT, ".env") });
if (!process.env.REDIS_URL)
  dotenv.config({ path: path.join(ROOT, ".env.github") });
export const config = {
  port: Number(process.env.PORT || 4000),
  origin: process.env.APP_ORIGIN || "http://localhost:5173",
  production: process.env.NODE_ENV === "production",
  jwtSecret: process.env.JWT_SECRET || randomBytes(48).toString("hex"),
  mongo: process.env.MONGO_URL || "",
  db: process.env.MONGO_DB || "devpilot",
  redis: process.env.REDIS_URL || "",
  githubApp: {
    clientId: process.env.GITHUB_APP_CLIENT_ID?.trim(),
    clientSecret: process.env.GITHUB_APP_CLIENT_SECRET?.trim(),
    slug: process.env.GITHUB_APP_SLUG?.trim(),
    key: process.env.GITHUB_APP_STORAGE_KEY?.trim(),
  },
  githubToken: process.env.GITHUB_TOKEN || "",
  geminiKey: process.env.GEMINI_API_KEY?.trim(),
  aiMode: process.env.AI_MODE || "demo",
  aiKey: process.env.OPENAI_API_KEY || "",
  model: process.env.OPENAI_MODEL || "gpt-4o-mini",
  embeddingModel:
    process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
  embeddingDim: Number(process.env.EMBEDDING_DIM || 1536),
  qdrant: process.env.QDRANT_URL || "http://localhost:6333",
  qdrantKey: process.env.QDRANT_API_KEY || "",
  dataPath: process.env.DATA_PATH || path.join(ROOT, ".data", "store.json"),
};
if (
  config.production &&
  (!process.env.JWT_SECRET ||
    process.env.JWT_SECRET.length < 32 ||
    !config.mongo ||
    !config.redis)
)
  throw Error(
    "Production requires JWT_SECRET (32+ chars), MONGO_URL, and REDIS_URL",
  );
if (!["demo", "gemini", "openai"].includes(config.aiMode))
  throw Error("AI_MODE must be demo, gemini or openai");
if (config.aiMode === "openai" && !config.aiKey)
  throw Error("OPENAI_API_KEY required in openai mode");

if (config.production) {
  if (!/^https:\/\/[^/]+$/.test(config.origin) ||
      new URL(config.origin).origin !== config.origin)
    throw Error("Set APP_ORIGIN to the exact public HTTPS origin without a trailing slash.");
  if (process.env.DEVPILOT_LOCAL_CHECKS === "1")
    throw Error("Local validation requires the trusted desktop edition.");
  if (config.aiMode === "gemini" && !config.geminiKey)
    throw Error("Gemini mode requires GEMINI_API_KEY.");
}
