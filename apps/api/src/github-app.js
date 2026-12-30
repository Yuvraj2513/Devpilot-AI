import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { ApiError, token } from "@devpilot/core";

function fail(message) {
  throw new ApiError(409, "GITHUB_APP", message);
}
const minutes = 60000;
export function githubApp(
  api,
  { cfg, store, auth, session, throttle, client },
) {
  const { clientId, clientSecret, slug, key } = cfg.githubApp || {};
  const enabled = !!(
    clientSecret &&
    /^[a-z0-9-]+$/i.test(slug || "") &&
    clientId &&
    /^[a-f0-9]{64}$/i.test(key || "") &&
    /^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(
      cfg.origin,
    )
  );
  const callback = "/api/v1/github/callback";
  const redirect_uri = cfg.origin + callback;
  const pending = new Map(),
    renewing = new Map();
  const cookie = {
    httpOnly: true,
    secure: cfg.origin?.startsWith("https:"),
    sameSite: "lax",
    path: callback,
  };
  const linkFor = (ownerId) => store.get("githubLinks", { ownerId, clientId });
  const requireConfig = () => {
    if (!enabled) fail("Complete GitHub App setup first.");
  };
  function cryptKey() {
    return Buffer.from(key, "hex");
  }
  function aad(link) {
    return Buffer.from(
      JSON.stringify([link.ownerId, link.githubId, clientId, link.id]),
    );
  }
  function seal(link, data) {
    if (
      !data.access_token ||
      !data.refresh_token ||
      !Number.isFinite(data.expires_in) ||
      !Number.isFinite(data.refresh_token_expires_in)
    )
      fail("Enable expiring user tokens on the GitHub App and reconnect.");
    const iv = randomBytes(12),
      c = createCipheriv("aes-256-gcm", cryptKey(), iv);
    c.setAAD(aad(link));
    const bytes = Buffer.concat([
      c.update(
        JSON.stringify({
          access: data.access_token,
          refresh: data.refresh_token,
        }),
      ),
      c.final(),
    ]);
    return {
      vault: Buffer.concat([iv, c.getAuthTag(), bytes]).toString("base64"),
      until: Date.now() + data.expires_in * 1000,
      refreshUntil: Date.now() + data.refresh_token_expires_in * 1000,
    };
  }
  function open(link) {
    try {
      const b = Buffer.from(link.vault, "base64"),
        d = createDecipheriv("aes-256-gcm", cryptKey(), b.subarray(0, 12));
      d.setAAD(aad(link));
      d.setAuthTag(b.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"),
      );
    } catch {
      fail("Restore the GitHub encryption key or reconnect GitHub.");
    }
  }
  async function exchange(params) {
    try {
      const r = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          ...params,
        }).toString(),
      });
      const data = await r.json();
      if (r.ok && data.access_token) return data;
    } catch {}
    fail(
      "GitHub authorization failed. Reconnect GitHub and check the App settings.",
    );
  }
  async function authorize(link) {
    if (link.until > Date.now() + minutes) return client(open(link).access);
    if (link.refreshUntil <= Date.now())
      fail("Authorization expired. Reconnect GitHub.");
    if (!renewing.has(link.id)) {
      const task = (async () => {
        const current = await linkFor(link.ownerId);
        if (current?.id !== link.id) fail("GitHub was disconnected.");
        if (current.until > Date.now() + minutes)
          return client(open(current).access);
        const tokens = await exchange({
          grant_type: "refresh_token",
          refresh_token: open(current).refresh,
        });
        const updated = await store.update(
          "githubLinks",
          { id: link.id, vault: current.vault },
          seal(current, tokens),
        );
        if (!updated) fail("Connection changed. Please retry.");
        return client(tokens.access_token);
      })().finally(() => renewing.delete(link.id));
      renewing.set(link.id, task);
    }
    return renewing.get(link.id);
  }
  function start(intent) {
    return async (req, res) => {
      requireConfig();
      await throttle("oauth:" + req.ip, 30, 10 * minutes);
      for (const [id, flow] of pending)
        if (flow.expires < Date.now()) pending.delete(id);
      if (pending.size >= 1000)
        fail("Too many pending authorizations. Try later.");
      const state = token(),
        verifier = token(),
        binding = token();
      pending.set(state, {
        intent,
        verifier,
        binding,
        sid: req.sessionId,
        ownerId: req.userId,
        expires: Date.now() + 10 * minutes,
      });
      res.cookie("dp_oauth", binding, { ...cookie, maxAge: 10 * minutes });
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri,
        state,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
      });
      res.json({ url: "https://github.com/login/oauth/authorize?" + params });
    };
  }
  api.post("/github/login", start("login"));
  api.post("/github/link", auth, start("link"));
  api.get("/github/callback", async (req, res) => {
    res.set("Referrer-Policy", "no-referrer");
    const finish = (code) => res.redirect(303, cfg.origin + "/?github=" + code);
    const { code, state } = req.query;
    const flow = pending.get(state);
    if (!enabled || !flow || flow.binding !== req.cookies.dp_oauth)
      return finish("invalid");
    pending.delete(state);
    res.clearCookie("dp_oauth", cookie);
    if (
      flow.expires < Date.now() ||
      typeof code !== "string" ||
      !code ||
      code.length > 512
    )
      return finish("invalid");
    try {
      if (flow.intent === "link") {
        const s = await store.get("sessions", {
          id: flow.sid,
          userId: flow.ownerId,
          revoked: false,
        });
        if (!s || s.expiresAt <= Date.now()) return finish("invalid");
      }
      const tokens = await exchange({
        code,
        code_verifier: flow.verifier,
        redirect_uri,
      });
      const user = await client(tokens.access_token)("/user");
      if (!Number.isSafeInteger(user.id) || !user.login)
        return finish("invalid");
      const githubId = String(user.id);
      let current = await store.get("githubLinks", { githubId, clientId });
      if (flow.intent === "login" && !current) return finish("unlinked");
      const ownerId = flow.intent === "link" ? flow.ownerId : current.ownerId;
      if (
        (current && current.ownerId !== ownerId) ||
        (!current && (await linkFor(ownerId)))
      )
        return finish("conflict");
      const identity = current || {
        id: randomUUID(),
        githubId,
        clientId,
        ownerId,
      };
      const credentials = { ...seal(identity, tokens), login: user.login };
      if (current) {
        if (
          !(await store.update("githubLinks", { id: current.id }, credentials))
        )
          return finish("invalid");
      } else await store.insert("githubLinks", { ...identity, ...credentials });
      if (flow.intent === "login") await session(res, { id: ownerId });
      return finish(flow.intent === "login" ? "signed-in" : "linked");
    } catch {
      return finish("failed");
    }
  });
  api.get("/github", auth, async (req, res) => {
    const link = enabled && (await linkFor(req.userId));
    res.json({
      enabled,
      login: link?.login || null,
      install: enabled
        ? "https://github.com/apps/" + slug + "/installations/new"
        : null,
    });
  });
  api.post("/github/unlink", auth, async (req, res) => {
    requireConfig();
    await store.remove("githubLinks", { ownerId: req.userId, clientId });
    res.json({ ok: true });
  });
  async function identity(req, r) {
    if (!enabled || !r.appLinkId) return null;
    const link = await linkFor(req.userId);
    return link?.id === r.appLinkId ? link : null;
  }
  async function connect(req, r, base) {
    requireConfig();
    const link = await linkFor(req.userId);
    if (!link) fail("Link your GitHub account first.");
    const gh = await authorize(link);
    const meta = await gh(base);
    if (
      meta.private ||
      String(meta.owner?.id) !== link.githubId ||
      !meta.permissions?.push ||
      meta.full_name?.toLowerCase() !==
        (r.githubOwner + "/" + r.githubName).toLowerCase()
    )
      fail("Choose your own public repository with write access.");
    const installations = await gh("/user/installations?per_page=100");
    const app = installations.installations?.find(
      (i) => String(i.account?.id) === link.githubId && !i.suspended_at,
    );
    if (
      !app ||
      app.permissions?.contents !== "write" ||
      app.permissions?.pull_requests !== "write"
    )
      fail(
        "Install this GitHub App for your account with Contents and Pull requests write access.",
      );
    let found = false;
    for (let page = 1; page <= 10; page++) {
      const list = await gh(
        "/user/installations/" +
          app.id +
          "/repositories?per_page=100&page=" +
          page,
      );
      if (list.repositories.some((x) => x.id === meta.id)) {
        found = true;
        break;
      }
      if (list.repositories.length < 100) break;
    }
    if (!found) fail("Grant the GitHub App access to this repository first.");
    const updated = await store.update(
      "repositories",
      { id: r.id, ownerId: req.userId },
      { appLinkId: link.id, appRepoId: meta.id },
    );
    if (!updated) fail("Repository missing.");
    return link.login;
  }
  async function connection(req, r) {
    const link = await identity(req, r);
    if (!link) return null;
    const gh = await authorize(link);
    return {
      login: link.login,
      githubId: link.githubId,
      repoId: r.appRepoId,
      gh,
      valid: async () => {
        const latest = await store.get("repositories", {
          id: r.id,
          ownerId: req.userId,
          appLinkId: link.id,
        });
        return !!latest && !!(await identity(req, latest));
      },
    };
  }
  return { enabled, identity, connect, connection };
}
