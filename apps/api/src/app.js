import { validationQueue } from "./validation.js";
import { registerBundles } from "./bundles.js";
import { githubApp } from "./github-app.js";
import { client, registerPulls, buildChange } from "./pulls.js";
import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { z, ZodError } from "zod";
import path from "node:path";
import { existsSync } from "node:fs";
import {
  ROOT,
  ApiError,
  parseRepo,
  hashPassword,
  verifyPassword,
  token,
  digest,
  answerQuestion,
  removeSemantic,
  propose,
  deleteVectors,
} from "@devpilot/core";
const HOUR = 3600000;
const credentials = z.object({
  email: z
    .string()
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(10).max(128),
});
const need = (x, message = "Resource not found") => {
  if (!x) throw new ApiError(404, "NOT_FOUND", message);
  return x;
};
const publicUser = (u) => ({ id: u.id, email: u.email });
const summary = (r) => r;
export function createApp({ store, cfg, enqueue, redis, runnerSecret }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "connect-src": ["'self'", "http://127.0.0.1:4818"],
          "upgrade-insecure-requests": cfg.production ? [] : null,
          "script-src": ["'self'"],
          "style-src": ["'self'", "'unsafe-inline'"],
        },
      },
    }),
  );
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set("X-Request-Id", req.requestId);
    next();
  });
  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());
  const mem = new Map();
  const chatLimit = z.coerce
    .number()
    .int()
    .min(1)
    .max(10000)
    .parse(cfg.chatDailyLimit ?? process.env.CHAT_DAILY_LIMIT ?? 20);
  const changeLimit = z.coerce
    .number()
    .int()
    .min(1)
    .max(10000)
    .parse(cfg.changeDailyLimit ?? process.env.CHANGE_DAILY_LIMIT ?? 10);
  const countProposal = (req) =>
    throttle("change:" + req.userId, changeLimit, 24 * HOUR);
  async function throttle(key, max, windowMs) {
    let count, ttl;
    if (redis) {
      [count, ttl] = await redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]); end; return {n,redis.call('PTTL',KEYS[1])}",
        1,
        `devpilot:limit:${key}`,
        windowMs,
      );
    } else {
      const now = Date.now();
      if (mem.size > 10000)
        for (const [k, v] of mem) if (v.until < now) mem.delete(k);
      if (mem.size >= 12000 && !mem.has(key))
        throw new ApiError(503, "BUSY", "Try again later.");
      let x = mem.get(key);
      if (!x || x.until <= now) x = { count: 0, until: now + windowMs };
      x.count++;
      mem.set(key, x);
      count = x.count;
      ttl = x.until - now;
    }
    if (count > max)
      throw Object.assign(
        new ApiError(
          429,
          "RATE_LIMIT",
          "Request limit reached. Try again later.",
        ),
        { retryAfter: Math.max(1, Math.ceil(ttl / 1000)) },
      );
  }
  const api = express.Router();
  app.use("/api/v1", api);
  api.use(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    await throttle(`ip:${req.ip}`, 240, 60000);
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (req.get("X-DevPilot-Request") !== "1")
        throw new ApiError(403, "CSRF", "Missing request verification header.");
      const origin = req.get("Origin");
      if (origin && origin !== cfg.origin)
        throw new ApiError(403, "CSRF", "Origin not allowed.");
    }
    next();
  });
  const cookie = {
    httpOnly: true,
    sameSite: "strict",
    secure: cfg.production,
    path: "/api/v1",
  };
  function access(res, userId, sid) {
    res.cookie(
      "dp_access",
      jwt.sign({ sub: userId, sid }, cfg.jwtSecret, {
        algorithm: "HS256",
        expiresIn: "15m",
        issuer: "devpilot",
      }),
      { ...cookie, maxAge: 900000 },
    );
  }
  function refresh(res, raw) {
    res.cookie("dp_refresh", raw, { ...cookie, maxAge: 7 * 24 * HOUR });
  }
  async function session(res, u) {
    const raw = token();
    const s = await store.insert("sessions", {
      userId: u.id,
      refreshHash: digest(raw),
      expiresAt: Date.now() + 7 * 24 * HOUR,
      revoked: false,
    });
    access(res, u.id, s.id);
    refresh(res, raw);
  }
  async function auth(req, res, next) {
    let p;
    try {
      p = jwt.verify(req.cookies.dp_access, cfg.jwtSecret, {
        algorithms: ["HS256"],
        issuer: "devpilot",
      });
    } catch {
      throw new ApiError(401, "UNAUTHENTICATED", "Please sign in.");
    }
    const s = await store.get("sessions", {
      id: p.sid,
      userId: p.sub,
      revoked: false,
    });
    if (!s || s.expiresAt <= Date.now())
      throw new ApiError(401, "UNAUTHENTICATED", "Session expired.");
    req.userId = p.sub;
    req.sessionId = p.sid;
    next();
  }
  const github = githubApp(api, {
    cfg,
    store,
    auth,
    session,
    throttle,
    client,
  });
  api.get("/meta", (req, res) =>
    res.json({
      version: "0.15.0",
      githubApp: github.enabled,
      mode: cfg.aiMode,
      storage: cfg.mongo ? "mongodb" : "local",
      queue: cfg.redis ? "redis" : "in-process",
      helperReady: validation.online(),
    }),
  );
  app.get("/health", (req, res) => res.json({ status: "ok" }));
  api.post("/auth/register", async (req, res) => {
    await throttle(`register:${req.ip}`, 12, HOUR);
    const { email, password } = credentials.parse(req.body);
    const u = await store.insert("users", {
      email,
      passwordHash: await hashPassword(password),
    });
    await session(res, u);
    res.status(201).json(publicUser(u));
  });
  api.post("/auth/login", async (req, res) => {
    await throttle(`login:${req.ip}`, 20, HOUR);
    const { email, password } = credentials.parse(req.body);
    const u = await store.get("users", { email });
    const hash = u?.passwordHash || "0".repeat(32) + ":" + "0".repeat(128);
    if (!(await verifyPassword(password, hash)) || !u)
      throw new ApiError(401, "INVALID_LOGIN", "Invalid email or password.");
    await session(res, u);
    res.json(publicUser(u));
  });
  api.post("/auth/refresh", async (req, res) => {
    const raw = req.cookies.dp_refresh;
    if (!raw) throw new ApiError(401, "UNAUTHENTICATED", "Please sign in.");
    const old = digest(raw);
    const s = await store.get("sessions", { refreshHash: old, revoked: false });
    if (!s || s.expiresAt <= Date.now())
      throw new ApiError(401, "UNAUTHENTICATED", "Session expired.");
    const fresh = token();
    if (
      !(await store.update(
        "sessions",
        { id: s.id, refreshHash: old, revoked: false },
        { refreshHash: digest(fresh) },
      ))
    )
      throw new ApiError(401, "UNAUTHENTICATED", "Session changed.");
    access(res, s.userId, s.id);
    refresh(res, fresh);
    res.json({ ok: true });
  });
  api.post("/auth/logout", async (req, res) => {
    if (req.cookies.dp_refresh) {
      const revoked = await store.update(
        "sessions",
        { refreshHash: digest(req.cookies.dp_refresh) },
        { revoked: true },
      );
      if (revoked) pulls.clear(revoked.id);
    }
    res.clearCookie("dp_access", cookie);
    res.clearCookie("dp_refresh", cookie);
    res.json({ ok: true });
  });
  const validation = validationQueue(api, store, runnerSecret);
  api.use(auth);
  // A read never starts a new window or consumes a chat request.
  api.get(["/usage/chat", "/usage/changes"], async (req, res) => {
    const chat = req.path.endsWith("/chat");
    const limit = chat ? chatLimit : changeLimit;
    const key = (chat ? "chat:" : "change:") + req.userId;
    let count = 0,
      ttl = 0;
    const readAt = Date.now();
    if (redis) {
      [count, ttl] = await redis.eval(
        "return {tonumber(redis.call('GET',KEYS[1]) or '0'),redis.call('PTTL',KEYS[1])}",
        1,
        "devpilot:limit:" + key,
      );
    } else {
      const entry = mem.get(key);
      if (entry) {
        count = entry.count;
        ttl = entry.until - readAt;
      }
    }
    res.set("Cache-Control", "no-store").json({
      limit,
      remaining: Math.max(0, limit - (ttl > 0 ? count : 0)),
      resetsAt: ttl > 0 ? readAt + ttl : null,
    });
  });
  api.get("/me", async (req, res) =>
    res.json(publicUser(need(await store.get("users", { id: req.userId })))),
  );
  const owned = async (req) =>
    need(
      await store.get("repositories", {
        id: req.params.id,
        ownerId: req.userId,
      }),
    );
  const ready = async (req) => {
    const r = await owned(req);
    if (r.status !== "ready")
      throw new ApiError(
        409,
        "NOT_READY",
        "Repository indexing is not complete.",
      );
    return r;
  };
  api.get("/repositories", async (req, res) =>
    res.json(
      (await store.list("repositories", { ownerId: req.userId }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(summary),
    ),
  );
  api.post("/repositories", async (req, res) => {
    await throttle(`import:${req.userId}`, 6, HOUR);
    const body = z
      .object({
        demo: z.boolean().optional(),
        url: z.string().max(250).optional(),
        consent: z.literal(true),
      })
      .parse(req.body);
    if ((await store.list("repositories", { ownerId: req.userId })).length >= 3)
      throw new ApiError(
        409,
        "REPO_LIMIT",
        "Delete a repository before importing another (limit: 3).",
      );
    const meta = body.demo
      ? { owner: "devpilot", name: "sample-api", sourceUrl: "demo:sample-api" }
      : parseRepo(body.url || "");
    const repo = await store.insert("repositories", {
      ownerId: req.userId,
      githubOwner: meta.owner,
      githubName: meta.name,
      sourceUrl: meta.sourceUrl,
      demo: !!body.demo,
      status: "queued",
      progress: 0,
      fileCount: 0,
      commitSha: null,
      mode: cfg.aiMode,
    });
    const job = await store.insert("jobs", {
      repoId: repo.id,
      ownerId: req.userId,
      type: "index",
      status: "queued",
      progress: 0,
    });
    try {
      await enqueue(job.id);
    } catch {
      await store.update(
        "repositories",
        { id: repo.id },
        { status: "failed", error: "Queue unavailable" },
      );
      await store.update(
        "jobs",
        { id: job.id },
        { status: "failed", error: "Queue unavailable" },
      );
      throw new ApiError(
        503,
        "QUEUE_UNAVAILABLE",
        "Unable to queue repository.",
      );
    }
    res.status(202).json({ repository: repo, jobId: job.id });
  });
  api.get("/repositories/:id", async (req, res) => res.json(await owned(req)));
  api.post("/repositories/:id/semantic", async (req, res) => {
    const r = await ready(req);
    if (cfg.aiMode !== "gemini" || req.body?.consent !== true)
      throw new ApiError(
        400,
        "CONSENT",
        "Gemini indexing requires explicit consent.",
      );
    await throttle("semantic:" + req.userId, 4, 24 * HOUR);
    const lock = await store.update(
      "repositories",
      { id: r.id, ownerId: req.userId, status: "ready" },
      {
        status: "building",
        semantic: "building",
        semanticError: null,
        semanticProgress: 0,
      },
    );
    if (!lock) throw new ApiError(409, "BUSY", "Indexing already in progress.");
    let job;
    try {
      job = await store.insert("jobs", {
        ownerId: req.userId,
        repoId: r.id,
        commitSha: r.commitSha,
        type: "semantic",
        consent: true,
        status: "queued",
        progress: 0,
      });
      await enqueue(job.id);
    } catch {
      if (job) await store.update("jobs", { id: job.id }, { status: "failed" });
      await store.update(
        "repositories",
        { id: r.id },
        {
          status: "ready",
          semantic: "failed",
          semanticError: "Queue unavailable",
        },
      );
      throw new ApiError(503, "QUEUE", "Could not start indexing.");
    }
    res.status(202).json({ jobId: job.id });
  });
  const pulls = registerPulls(api, {
    cfg,
    countProposal,
    store,
    ready,
    throttle,
    github,
    validation,
  });
  api.post("/repositories/:id/sync", async (req, res) => {
    const r = await ready(req);
    if (r.demo || cfg.aiMode === "openai")
      throw new ApiError(
        400,
        "SYNC",
        "Sync requires a public GitHub import in demo or Gemini mode.",
      );
    if (pulls.busy(r.id))
      throw new ApiError(409, "BUSY", "Wait for the pending GitHub operation.");
    await throttle("sync:" + req.userId, 8, HOUR);
    const ownerId = req.userId,
      repoId = r.id;
    const scope = {
      id: repoId,
      ownerId,
      status: "ready",
      commitSha: r.commitSha,
    };
    if (
      !(await store.update("repositories", scope, {
        status: "syncing",
        progress: 0,
        syncError: null,
      }))
    )
      throw new ApiError(409, "BUSY", "Sync already running.");
    let job;
    try {
      job = await store.insert("jobs", {
        repoId,
        ownerId,
        type: "sync",
        commitSha: r.commitSha,
        status: "queued",
        progress: 0,
      });
      await enqueue(job.id);
    } catch {
      if (job) await store.update("jobs", { id: job.id }, { status: "failed" });
      await store.update(
        "repositories",
        { ...scope, status: "syncing" },
        { status: "ready", progress: 100, syncError: "Queue unavailable." },
      );
      throw new ApiError(503, "QUEUE", "Cannot start sync.");
    }
    res.status(202).json({ jobId: job.id });
  });
  api.delete("/repositories/:id", async (req, res) => {
    const r = await owned(req);
    if (
      (await store.list("jobs", { repoId: r.id, ownerId: req.userId })).some(
        (j) => ["queued", "running"].includes(j.status),
      )
    )
      throw new ApiError(409, "BUSY", "Wait for active jobs before deleting.");
    if (pulls.busy(r.id))
      throw new ApiError(409, "BUSY", "Wait for GitHub to finish.");
    pulls.forget(r.id);
    if (r.semantic) await removeSemantic(cfg, r);
    await deleteVectors(cfg, r);
    for (const c of [
      "files",
      "findings",
      "reviews",
      "jobs",
      "conversations",
      "messages",
      "proposals",
    ])
      await store.remove(c, { repoId: r.id, ownerId: req.userId });
    await store.remove("repositories", { id: r.id, ownerId: req.userId });
    res.json({ ok: true });
  });
  api.get("/repositories/:id/files", async (req, res) => {
    const r = await ready(req);
    const rows = await store.list("files", {
      repoId: r.id,
      commitSha: r.commitSha,
      ownerId: req.userId,
    });
    res.json(
      rows
        .map(({ content, ...f }) => f)
        .sort((a, b) => a.path.localeCompare(b.path)),
    );
  });
  api.get("/repositories/:id/files/:fileId", async (req, res) => {
    const r = await ready(req);
    res.json(
      need(
        await store.get("files", {
          id: req.params.fileId,
          commitSha: r.commitSha,
          repoId: r.id,
          ownerId: req.userId,
        }),
      ),
    );
  });
  function requireConsent(req, res, next) {
    if (cfg.aiMode === "gemini" && req.body?.geminiConsent !== true)
      throw new ApiError(
        403,
        "CONSENT",
        "Confirm sharing this request with Gemini.",
      );
    next();
  }
  registerBundles(api, {
    cfg,
    store,
    ready,
    requireConsent,
    countProposal,
    buildChange,
  });
  api.post("/repositories/:id/changes", requireConsent, async (req, res) => {
    if (cfg.aiMode !== "gemini")
      throw new ApiError(400, "MODE", "Changes require Gemini mode.");
    const repo = await ready(req);
    if (repo.demo)
      throw new ApiError(400, "SAMPLE", "Select a GitHub repository.");
    const { fileId, kind, sourceId, index } = z
      .object({
        fileId: z.string().uuid(),
        kind: z.enum(["message", "finding"]),
        sourceId: z.string().uuid(),
        index: z.number().int().min(0).default(0),
      })
      .parse(req.body);
    const scope = { repoId: repo.id, ownerId: req.userId };
    const file = need(
      await store.get("files", {
        ...scope,
        id: fileId,
        commitSha: repo.commitSha,
      }),
    );
    let source, suggestion;
    if (kind === "message") {
      const message = need(
        await store.get("messages", {
          ...scope,
          id: sourceId,
          role: "assistant",
          mode: "gemini",
        }),
      );
      source = need(message.citations?.[index]);
      need(source.fileId === file.id && source.path === file.path);
      suggestion = message.content;
    } else {
      source = need(
        await store.get("findings", { ...scope, id: sourceId, fileId }),
      );
      suggestion = [source.title, source.explanation, source.suggestion].join(
        "\n",
      );
    }
    await throttle("change:" + req.userId, 10, 24 * HOUR);
    const edit = await propose(cfg, file, source, suggestion);
    buildChange(file, edit);
    const row = await store.insert("proposals", {
      ...scope,
      fileId,
      snapshot: repo.commitSha,
      edit,
      kind,
      sourceId,
    });
    res.json({ ...edit, proposalId: row.id });
  });
  api.post("/repositories/:id/reviews", requireConsent, async (req, res) => {
    await throttle(`review:${req.userId}`, 10, 24 * HOUR);
    const r = await ready(req);
    const { fileId } = z.object({ fileId: z.string().uuid() }).parse(req.body);
    const f = need(
      await store.get("files", {
        id: fileId,
        commitSha: r.commitSha,
        repoId: r.id,
        ownerId: req.userId,
      }),
    );
    const review = await store.insert("reviews", {
      fileId: f.id,
      filePath: f.path,
      commitSha: r.commitSha,
      repoId: r.id,
      ownerId: req.userId,
      mode: cfg.aiMode,
      status: "queued",
      findingCount: 0,
    });
    const job = await store.insert("jobs", {
      reviewId: review.id,
      geminiConsent: req.body.geminiConsent === true,
      fileId: f.id,
      repoId: r.id,
      ownerId: req.userId,
      type: "review",
      status: "queued",
      progress: 0,
    });
    try {
      await enqueue(job.id);
    } catch {
      await store.update("reviews", { id: review.id }, { status: "failed" });
      await store.update("jobs", { id: job.id }, { status: "failed" });
      throw new ApiError(503, "QUEUE_UNAVAILABLE", "Unable to queue review.");
    }
    res.status(202).json({ review, jobId: job.id });
  });
  api.get("/repositories/:id/reviews", async (req, res) => {
    const r = await owned(req);
    res.json(
      (await store.list("reviews", { repoId: r.id, ownerId: req.userId }))
        .filter(
          (v) =>
            (v.commitSha || r.originalCommit || r.commitSha) === r.commitSha,
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  });
  api.get("/reviews/:id", async (req, res) => {
    const review = need(
      await store.get("reviews", { id: req.params.id, ownerId: req.userId }),
    );
    res.json({
      ...review,
      findings: await store.list("findings", {
        reviewId: review.id,
        ownerId: req.userId,
      }),
    });
  });
  api.patch("/findings/:id", async (req, res) => {
    const { status } = z
      .object({ status: z.enum(["open", "resolved", "dismissed"]) })
      .parse(req.body);
    res.json(
      need(
        await store.update(
          "findings",
          { id: req.params.id, ownerId: req.userId },
          { status },
        ),
      ),
    );
  });
  api.get("/jobs/:id", async (req, res) =>
    res.json(
      need(await store.get("jobs", { id: req.params.id, ownerId: req.userId })),
    ),
  );
  api.get("/repositories/:id/conversations", async (req, res) => {
    const r = await owned(req);
    res.json(
      await store.list("conversations", { repoId: r.id, ownerId: req.userId }),
    );
  });
  api.post("/repositories/:id/conversations", async (req, res) => {
    const r = await ready(req);
    const existing = await store.get("conversations", {
      repoId: r.id,
      commitSha: r.commitSha,
      ownerId: req.userId,
    });
    res.status(existing ? 200 : 201).json(
      existing ||
        (await store.insert("conversations", {
          repoId: r.id,
          ownerId: req.userId,
          commitSha: r.commitSha,
          title: "Repository assistant",
        })),
    );
  });
  api.get("/conversations/:id/messages", async (req, res) => {
    const c = need(
      await store.get("conversations", {
        id: req.params.id,
        ownerId: req.userId,
      }),
    );
    res.json(
      (
        await store.list("messages", {
          conversationId: c.id,
          ownerId: req.userId,
        })
      ).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    );
  });
  api.post("/conversations/:id/messages", requireConsent, async (req, res) => {
    await throttle(`chat:${req.userId}`, chatLimit, 24 * HOUR);
    const c = need(
      await store.get("conversations", {
        id: req.params.id,
        ownerId: req.userId,
      }),
    );
    const r = need(
      await store.get("repositories", { id: c.repoId, ownerId: req.userId }),
    );
    if (c.commitSha !== r.commitSha || r.status !== "ready")
      throw new ApiError(
        409,
        "SNAPSHOT",
        "Snapshot changed. Reopen the assistant.",
      );
    const { question } = z
      .object({ question: z.string().trim().min(3).max(1000) })
      .parse(req.body);
    const files = await store.list("files", {
      repoId: r.id,
      commitSha: r.commitSha,
      ownerId: req.userId,
    });
    const history =
      cfg.aiMode === "gemini" && req.body.includeHistory === true
        ? await store.list("messages", {
            conversationId: c.id,
            ownerId: req.userId,
            repoId: r.id,
          })
        : [];
    const answer = await answerQuestion(cfg, r, files, question, history);
    const common = { conversationId: c.id, repoId: r.id, ownerId: req.userId };
    const user = await store.insert("messages", {
      ...common,
      role: "user",
      content: question,
    });
    const assistant = await store.insert("messages", {
      ...common,
      role: "assistant",
      content: answer.answer,
      citations: answer.citations,
      related: answer.related,
      retrieval:
        answer.retrieval ||
        (cfg.aiMode === "gemini" && r.semantic === "ready"
          ? "hybrid"
          : undefined),
      mode: cfg.aiMode,
    });
    res.status(201).json({ user, assistant });
  });
  api.use((req, res) =>
    res.status(404).json({
      code: "NOT_FOUND",
      message: "API endpoint not found.",
      requestId: req.requestId,
    }),
  );
  const dist = path.join(ROOT, "apps/web/dist");
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/.*/, (req, res) => res.sendFile(path.join(dist, "index.html")));
  }
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err.status || 500;
    let code = err.code || "INTERNAL";
    let message =
      status < 500
        ? err.message
        : "The service could not complete this request.";
    if (err instanceof ZodError) {
      status = 400;
      code = "INVALID_INPUT";
      message = err.issues.map((x) => x.message).join("; ");
    }
    if (err.code === 11000) {
      status = 409;
      code = "CONFLICT";
      message = "This item already exists.";
    }
    if (err instanceof ApiError) message = err.message;
    if (err.retryAfter) res.set("Retry-After", String(err.retryAfter));
    if (status >= 500)
      console.error(
        JSON.stringify({
          requestId: req.requestId,
          code: String(code),
          status,
        }),
      );
    res
      .status(status)
      .json({ code: String(code), message, requestId: req.requestId });
  });
  return app;
}
