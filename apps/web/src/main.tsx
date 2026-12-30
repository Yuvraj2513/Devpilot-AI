import { BundleBuilder } from "./BundleBuilder";
import { Pulls } from "./Pulls";
import { ChangePanel, type Proposal } from "./ChangePanel";
import { AnswerText, SourceLine } from "./Reading";
import React, { useEffect, useState, useCallback } from "react";
import { createRoot } from "react-dom/client";
import {
  Moon,
  Sun,
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  BookOpen,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Command,
  ExternalLink,
  FileCode2,
  FolderGit2,
  GitBranch,
  Github,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  X,
  AlertTriangle,
  LoaderCircle,
  ScanLine,
  PanelLeftClose,
  CheckCircle2,
  Clock3,
  Send,
  Settings2,
  GitCommitHorizontal,
  RefreshCw,
} from "lucide-react";
import "./style.css";
type User = { id: string; email: string };
type Repo = {
  syncError?: string;
  lastSyncAt?: string;
  semantic?: string;
  semanticError?: string;
  semanticProgress?: number;
  semanticCount?: number;
  id: string;
  githubOwner: string;
  githubName: string;
  sourceUrl: string;
  demo: boolean;
  status: string;
  progress: number;
  fileCount: number;
  commitSha: string | null;
  branch?: string;
  error?: string;
  createdAt: string;
  mode: string;
};
type FileRecord = {
  id: string;
  path: string;
  lineCount: number;
  size: number;
  content?: string;
};
type Finding = {
  id: string;
  severity: string;
  title: string;
  explanation: string;
  suggestion: string;
  startLine: number;
  endLine: number;
  evidence: string;
  source: string;
  status: string;
  filePath: string;
};
type Review = {
  id: string;
  fileId: string;
  filePath: string;
  status: string;
  findingCount: number;
  mode: string;
  createdAt: string;
  findings?: Finding[];
  error?: string;
};
type Citation = {
  fileId: string;
  path: string;
  startLine: number;
  endLine: number;
};
type Message = {
  related?: Citation[];
  retrieval?: string;
  id: string;
  role: string;
  content: string;
  citations?: Citation[];
  mode?: string;
};
type Meta = {
  githubApp?: boolean;
  version?: string;
  mode: string;
  storage: string;
  queue: string;
};
let refreshing: Promise<unknown> | null = null;
async function api<T>(
  path: string,
  opts: RequestInit = {},
  retry = true,
): Promise<T> {
  const r = await fetch("/api/v1" + path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      "X-DevPilot-Request": "1",
      ...opts.headers,
    },
    credentials: "same-origin",
  });
  if (r.status === 401 && retry && !path.startsWith("/auth/")) {
    try {
      refreshing ??= api("/auth/refresh", { method: "POST" }, false).finally(
        () => (refreshing = null),
      );
      await refreshing;
      return api(path, opts, false);
    } catch {
      /* surface original error */
    }
  }
  const v = await r.json();
  if (!r.ok) {
    const delay = Number(r.headers.get("Retry-After"));
    if (r.status === 429 && v.code === "RATE_LIMIT" && delay > 0) {
      const next = new Date(Date.now() + delay * 1000).toLocaleString();
      throw Error(
        "DevPilot request limit reached. Try again after " + next + ".",
      );
    }
    if(r.status===409 && v.code==="DUPLICATE_PR" && Number.isSafeInteger(v.number)&&v.number>0)
      throw Object.assign(Error(v.message),{duplicatePR:v.number});
    throw Error(v.message || "Request failed");
  }
  return v;
}
const post = <T,>(p: string, v: unknown) =>
  api<T>(p, { method: "POST", body: JSON.stringify(v) });
const formatDate = (d: string) =>
  new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const short = (x: string | null) => x?.slice(0, 8) || "—";
function Brand() {
  return (
    <div className="brand">
      <span className="brandmark">
        <Command size={20} />
      </span>
      <span>
        DevPilot<span className="brand-ai"> AI</span>
      </span>
    </div>
  );
}
function Status({ status }: { status: string }) {
  return (
    <span className={"status " + status}>
      <i />
      {status === "ready"
        ? "Ready"
        : status === "completed"
          ? "Complete"
          : status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}
function ErrorNotice({
  message,
  onClose,
}: {
  message: string;
  onClose?: () => void;
}) {
  return message ? (
    <div className="notice error" role="alert">
      <AlertTriangle size={17} />
      <span>{message}</span>
      {onClose && (
        <button
          className="icon-btn"
          aria-label="Dismiss message"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      )}
    </div>
  ) : null;
}
const githubResult = new URLSearchParams(location.search).get("github");
if (githubResult) history.replaceState(null, "", location.pathname);
const githubMessages: Record<string, string> = {
  "signed-in": "Signed in with GitHub.",
  linked:
    "GitHub linked. Install the app for selected repositories, then connect from Pull requests.",
  unlinked:
    "Sign in with your DevPilot email first. Choose Link GitHub on Overview to enable GitHub sign-in.",
  conflict:
    "This account already has a different GitHub link. Check the account before reconnecting.",
  invalid: "GitHub authorization cancelled or expired. Try again.",
  failed:
    "GitHub could not complete authorization. Check the app callback, client secret and expiring token setting.",
};
async function beginGithub(action: "link" | "login") {
  const { url } = await post<{ url: string }>("/github/" + action, {});
  location.assign(url);
}
function GithubAccount() {
  const [info, setInfo] = useState<{
    login: string | null;
    install: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ login: string | null; install: string }>("/github")
      .then(setInfo)
      .catch((e) => setError(e.message));
  }, []);
  async function update(unlink: boolean) {
    setBusy(true);
    try {
      if (!unlink) {
        await beginGithub("link");
        return;
      }
      await post("/github/unlink", {});
      setInfo((v) => v && { ...v, login: null });
      setConfirm(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="github-account">
      <Github size={22} />
      <div>
        <strong>
          {info?.login
            ? "Linked to @" + info.login
            : "Connect your GitHub account"}
        </strong>
        <p>
          {confirm
            ? "Unlinking removes stored tokens and GitHub sign-in. Your email login remains available."
            : info?.login
              ? "Choose which repositories to install on. Enable each one from Pull requests."
              : "Enable sign-in and automatic token renewal for this workspace."}
        </p>
        {error && <span role="alert">{error}</span>}
      </div>
      {info?.login && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() => update(false)}
        >
          Reconnect
        </button>
      )}
      {info?.login && (
        <a
          className="secondary"
          href={info.install}
          target="_blank"
          rel="noreferrer"
        >
          Install GitHub App ↗
        </a>
      )}
      <button
        className="secondary"
        disabled={busy || !info}
        onClick={() =>
          info?.login && !confirm
            ? setConfirm(true)
            : void update(!!info?.login)
        }
      >
        {confirm ? "Confirm unlink" : info?.login ? "Unlink" : "Link GitHub"}
      </button>
      {confirm && (
        <button className="secondary" onClick={() => setConfirm(false)}>
          Cancel
        </button>
      )}
    </div>
  );
}

function Auth({
  onAuth,
  meta,
}: {
  onAuth: (u: User) => void;
  meta: Meta | null;
}) {
  const [signup, setSignup] = useState(false),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      onAuth(
        await post<User>("/auth/" + (signup ? "register" : "login"), {
          email,
          password,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <header className="public-header">
        <Brand />
        <span className="status ready">
          <i />
          {meta?.mode === "openai" || meta?.mode === "gemini"
            ? "AI configured"
            : "Local demo mode"}
        </span>
      </header>
      <main className="auth-main">
        <section className="auth-hero">
          <div className="eyebrow">
            <span className="tiny-dot" /> REPOSITORY INTELLIGENCE
          </div>
          <h1>
            Understand every line.
            <br />
            <span>Ship with confidence.</span>
          </h1>
          <p>
            Bring your GitHub repository into a single workspace to explore
            source code, catch risky patterns, and find answers with evidence.
          </p>
          <div className="hero-flow">
            <div>
              <FolderGit2 size={21} />
              <span>Import a repository</span>
            </div>
            <ChevronRight size={18} />
            <div>
              <ScanLine size={21} />
              <span>Review the code</span>
            </div>
            <ChevronRight size={18} />
            <div>
              <MessageSquare size={21} />
              <span>Ask with context</span>
            </div>
          </div>
          <div className="mini-code">
            <div className="mini-head">
              <span>
                <i />
                <i />
                <i />
              </span>
              <span>server.js</span>
              <span>
                <Code2 size={14} />
              </span>
            </div>
            <div className="mini-lines">
              <span>01</span> <b>app</b>.post(<em>'/api/calculate'</em>, (req,
              res) =&gt; <i>{"{"}</i>
              <br />
              <span>02</span> &nbsp; const result ={" "}
              <strong>eval(req.body.expression)</strong>;<br />
              <span>03</span> &nbsp; res.json({"{ result }"});
              <br />
              <span>04</span> {"}"});
            </div>
            <div className="mini-finding">
              <AlertTriangle size={16} />
              <div>
                <strong>Dynamic code evaluation</strong>
                <small>Potential security risk · Line 2 · Static check</small>
              </div>
              <span className="severity high">High</span>
            </div>
          </div>
        </section>
        <section className="auth-card">
          <div className="auth-icon">
            <Terminal size={24} />
          </div>
          <h2>{signup ? "Create your workspace" : "Welcome back"}</h2>
          <p>
            {signup
              ? "Create an account to get started."
              : "Sign in to your developer workspace."}
          </p>
          <ErrorNotice message={error} />
          {githubResult && <p role="status">{githubMessages[githubResult]}</p>}
          {meta?.githubApp && !signup && (
            <>
              <button
                className="secondary full"
                disabled={busy}
                onClick={() =>
                  beginGithub("login").catch((e) => setError(e.message))
                }
              >
                <Github size={17} /> Sign in with GitHub
              </button>
              <p>First time? Sign in by email and link GitHub on Overview.</p>
            </>
          )}
          <form onSubmit={submit}>
            <label>
              Email address
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="you@example.com"
                autoComplete="email"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={10}
                maxLength={128}
                required
                placeholder="At least 10 characters"
                autoComplete={signup ? "new-password" : "current-password"}
              />
            </label>
            <button className="primary full" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={17} /> : null}
              {signup ? "Create account" : "Sign in"}
              <ArrowRight size={17} />
            </button>
          </form>
          <div className="auth-switch">
            {signup ? "Already have an account?" : "New to DevPilot?"}{" "}
            <button
              onClick={() => {
                setSignup(!signup);
                setError("");
              }}
            >
              {signup ? "Sign in" : "Create account"}
            </button>
          </div>
          <div className="auth-note">
            <ShieldCheck size={17} /> Repository source is never executed. Demo
            mode uses deterministic checks and retrieval.
          </div>
        </section>
      </main>
      <footer className="public-footer">
        <span>DevPilot AI</span>
        <span>Developer-first. Evidence-backed.</span>
      </footer>
    </div>
  );
}
function ImportDialog({
  onClose,
  onImport,
  meta,
}: {
  onClose: () => void;
  onImport: (url: string, demo: boolean) => Promise<void>;
  meta: Meta | null;
}) {
  const [url, setUrl] = useState(""),
    [consent, setConsent] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function run(demo: boolean) {
    setBusy(true);
    setError("");
    try {
      await onImport(url, demo);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-icon">
            <Github size={23} />
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <h2 id="import-title">Import a repository</h2>
        <p>
          Analyze a public GitHub repository or explore a safe sample project.
        </p>
        <ErrorNotice message={error} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(false);
          }}
        >
          <label>
            Public repository URL
            <input
              autoFocus
              type="url"
              placeholder="https://github.com/owner/repository"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>
              I have permission to process this source.{" "}
              {meta?.mode === "openai" || meta?.mode === "gemini"
                ? "Eligible source may be sent to the configured AI provider."
                : "Demo mode uses local deterministic analysis."}
            </span>
          </label>
          <button className="primary full" disabled={busy || !consent || !url}>
            {" "}
            {busy ? (
              <LoaderCircle size={17} className="spin" />
            ) : (
              <FolderGit2 size={17} />
            )}{" "}
            Import repository
          </button>
        </form>
        <div className="or">or</div>
        <button
          className="secondary full"
          disabled={busy || !consent}
          onClick={() => void run(true)}
        >
          <Terminal size={17} /> Load sample repository
        </button>
        <small className="muted">
          Up to 3 repositories, 100 eligible files per import.
        </small>
      </section>
    </div>
  );
}
type Budget = { limit: number; remaining: number; resetsAt: number | null };
function useChatBudget(kind: "chat" | "changes" = "chat") {
  const [value, setValue] = useState<Budget | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = React.useRef(0);
  const update = useCallback(async () => {
    const id = ++seq.current;
    try {
      const data = await api<Budget>("/usage/" + kind);
      if (id === seq.current) {
        setValue(data);
        setFailed(false);
      }
    } catch {
      if (id === seq.current) {
        setValue(null);
        setFailed(true);
      }
    }
  }, [kind]);
  useEffect(() => {
    void update();
    window.addEventListener("focus", update);
    const timer = window.setInterval(() => {
      if (!document.hidden) void update();
    }, 60000);
    return () => {
      seq.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [update]);
  useEffect(() => {
    if (!value?.resetsAt) return;
    const t = window.setTimeout(
      update,
      Math.max(1000, value.resetsAt - Date.now() + 250),
    );
    return () => window.clearTimeout(t);
  }, [value]);
  return { value, failed, update };
}
function BudgetReadout({
  budget,
}: {
  budget: ReturnType<typeof useChatBudget>;
}) {
  const data = budget.value;
  if (!data)
    return budget.failed ? (
      <button className="secondary" onClick={budget.update}>
        Retry usage check
      </button>
    ) : (
      <span className="skeleton" role="status">
        Checking chat usage…
      </span>
    );
  return (
    <div className="budget" role="status" data-empty={data.remaining === 0}>
      <span>
        <strong>
          {data.remaining} / {data.limit}
        </strong>{" "}
        DevPilot chats left
      </span>
      <progress
        aria-label="Chat requests remaining"
        max={data.limit}
        value={data.remaining}
      />
      <small>
        {data.resetsAt
          ? "Resets " +
            new Date(data.resetsAt).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })
          : "24 hours from first request"}{" "}
        · Provider limits separate
      </small>
    </div>
  );
}
function Dashboard({
  repos,
  onOpen,
  onImport,
  loading,
}: {
  repos: Repo[];
  onOpen: (r: Repo) => void;
  onImport: () => void;
  loading: boolean;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const budget = useChatBudget();
  const shown = repos.filter(
    (r) =>
      (filter === "all" || r.status === filter) &&
      `${r.githubOwner}/${r.githubName}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <main className="page dashboard">
      <div className="page-intro">
        <div>
          <div className="eyebrow">
            <span className="tiny-dot" /> WORKSPACE
          </div>
          <h1>Your repositories</h1>
          <p>Explore source files, ask questions and review changes.</p>
          <button className="primary" onClick={onImport}>
            <Plus size={18} /> Import repository
          </button>
        </div>
        <div className="usage-card">
          <div>
            <MessageSquare size={16} /> Chat allowance
          </div>
          <BudgetReadout budget={budget} />
        </div>
      </div>
      <div className="stats">
        <div>
          <span className="stat-icon">
            <FolderGit2 size={19} />
          </span>
          <span>
            Repositories
            <strong>
              {repos.length}
              <small> / 3</small>
            </strong>
          </span>
        </div>
        <div>
          <span className="stat-icon green">
            <CheckCircle2 size={19} />
          </span>
          <span>
            Indexed & ready
            <strong>{repos.filter((r) => r.status === "ready").length}</strong>
          </span>
        </div>
        <div>
          <span className="stat-icon purple">
            <FileCode2 size={19} />
          </span>
          <span>
            Source files
            <strong>{repos.reduce((s, r) => s + r.fileCount, 0)}</strong>
          </span>
        </div>
      </div>
      <section className="repo-section">
        <div className="section-header">
          <h2>Repository library</h2>
          <span className="muted">
            {shown.length} {shown.length === 1 ? "repository" : "repositories"}
          </span>
        </div>
        <div className="toolrow">
          <div className="search">
            <Search size={17} />
            <input
              aria-label="Search repositories"
              placeholder="Search repositories..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            aria-label="Filter repositories"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="ready">Ready</option>
            <option value="indexing">Indexing</option>
            <option value="queued">Queued</option>
            <option value="syncing">Syncing</option>
            <option value="building">Building index</option>
            <option value="failed">Failed</option>
          </select>
        </div>
        {loading ? (
          <div
            role="status"
            aria-label="Loading repositories"
            className="repo-grid"
          >
            {[0, 1, 2].map((i) => (
              <div key={i} className="repo-placeholder skeleton" />
            ))}
          </div>
        ) : shown.length ? (
          <div className="repo-grid">
            {shown.map((r) => (
              <button
                key={r.id}
                className="repo-card"
                onClick={() => onOpen(r)}
              >
                <div className="repo-card-top">
                  <div className="repo-symbol">
                    <Github size={23} />
                  </div>
                  <Status status={r.status} />
                </div>
                <h3>{r.githubName}</h3>
                <p>
                  {r.demo
                    ? "DevPilot sample repository"
                    : `${r.githubOwner}/${r.githubName}`}
                </p>
                <div className="repo-meta">
                  <span>
                    <FileCode2 size={15} />
                    {r.fileCount} files
                  </span>
                  <span>
                    <GitCommitHorizontal size={15} />
                    {short(r.commitSha)}
                  </span>
                </div>
                {["queued", "indexing"].includes(r.status) && (
                  <div className="progress">
                    <i style={{ width: `${r.progress}%` }} />
                  </div>
                )}
                {r.status === "failed" && (
                  <small className="failure">{r.error}</small>
                )}
                <div className="repo-footer">
                  <span>{formatDate(r.createdAt)}</span>
                  <span>
                    Open workspace <ArrowUpRight size={15} />
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty">
            <div className="empty-icon">
              <FolderGit2 size={29} />
            </div>
            <h3>
              {repos.length
                ? "No matching repositories"
                : "Your first repository starts here"}
            </h3>
            <p>
              {repos.length
                ? "Try another search or status filter."
                : "Import a public GitHub repository, or load our built-in sample to try the full workflow."}
            </p>
            {!repos.length && (
              <button className="primary" onClick={onImport}>
                <Plus size={17} /> Import repository
              </button>
            )}
          </div>
        )}
      </section>
      {repos.length === 0 && !loading && (
        <div className="help-bar">
          <div className="help-icon">
            <BookOpen size={19} />
          </div>
          <div>
            <strong>Start with a sample repository</strong>
            <p>
              Try code review and source-linked questions without a GitHub
              token.
            </p>
          </div>
          <button className="secondary" onClick={onImport}>
            Get started <ArrowRight size={15} />
          </button>
        </div>
      )}
    </main>
  );
}
function CodeView({
  file,
  range,
}: {
  file: FileRecord | null;
  range: [number, number] | null;
}) {
  useEffect(() => {
    if (range)
      document
        .getElementById("line-" + range[0])
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [range, file]);
  return (
    <div className="code-panel">
      <div className="panel-heading">
        <FileCode2 size={16} />
        <span>{file?.path || "No file selected"}</span>
        {file && <small>{file.lineCount} lines</small>}
      </div>
      <div className="code-scroll">
        {file?.content !== undefined ? (
          file.content.split("\n").map((line, i) => (
            <div
              key={i}
              id={"line-" + (i + 1)}
              className={
                "code-line " +
                (range && i + 1 >= range[0] && i + 1 <= range[1]
                  ? "highlight"
                  : "")
              }
            >
              <span>{i + 1}</span>
              <SourceLine line={line || " "} />
            </div>
          ))
        ) : (
          <div className="empty compact">Select a source file to inspect.</div>
        )}
      </div>
    </div>
  );
}
function Workspace({
  userId,
  repo,
  onBack,
  onDeleted,
  onRefresh,
  meta,
}: {
  userId: string;
  repo: Repo;
  onBack: () => void;
  onDeleted: () => void;
  onRefresh: () => Promise<void>;
  meta: Meta | null;
}) {
  const [files, setFiles] = useState<FileRecord[]>([]),
    [file, setFile] = useState<FileRecord | null>(null),
    [reviews, setReviews] = useState<Review[]>([]),
    [review, setReview] = useState<Review | null>(null),
    [selectedReview, setSelectedReview] = useState<string | null>(null),
    [tab, setTab] = useState("review"),
    [range, setRange] = useState<[number, number] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState("all"),
    [query, setQuery] = useState(""),
    [messages, setMessages] = useState<Message[]>([]),
    [conversation, setConversation] = useState(""),
    [question, setQuestion] = useState(""),
    [pendingQuestion, setPendingQuestion] = useState(""),
    [failedQuestion, setFailedQuestion] = useState(""),
    [deleteCheck, setDeleteCheck] = useState(false);
  const loadFile = useCallback(
    async (id: string, loc: [number, number] | null = null) => {
      try {
        setFile(await api<FileRecord>(`/repositories/${repo.id}/files/${id}`));
        setRange(loc);
        if (!loc) {
          setReview(null);
          setSelectedReview(null);
        }
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [repo.id],
  );
  const loadReviews = useCallback(async () => {
    try {
      setReviews(await api<Review[]>(`/repositories/${repo.id}/reviews`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [repo.id]);
  useEffect(() => {
    if (repo.status !== "ready") return;
    let live = true;
    api<FileRecord[]>(`/repositories/${repo.id}/files`)
      .then((v) => {
        if (!live) return;
        setFiles(v);
        if (v.length)
          void loadFile(v.find((x) => x.path === "server.js")?.id || v[0].id);
      })
      .catch((e) => setError(e.message));
    void loadReviews();
    return () => {
      live = false;
    };
  }, [repo.id, repo.status, loadFile, loadReviews]);
  const reviewing = reviews.some((r) =>
    ["queued", "running"].includes(r.status),
  );
  useEffect(() => {
    if (repo.status !== "ready") return;
    const id = window.setInterval(
      () => {
        if (!document.hidden) void loadReviews();
      },
      reviewing ? 1600 : 30000,
    );
    return () => clearInterval(id);
  }, [repo.status, loadReviews, reviewing]);
  const active =
    reviews.find((r) => r.id === selectedReview && r.fileId === file?.id) ||
    reviews.find((r) => r.fileId === file?.id);
  useEffect(() => {
    if (!active) {
      setReview(null);
      return;
    }
    let live = true;
    api<Review>(`/reviews/${active.id}`)
      .then((v) => {
        if (live) setReview(v);
      })
      .catch((e) => setError(e.message));
    return () => {
      live = false;
    };
  }, [active?.id, active?.status, active?.findingCount]);
  useEffect(() => {
    if (tab !== "chat" || repo.status !== "ready" || conversation) return;
    let live = true;
    post<{ id: string }>(`/repositories/${repo.id}/conversations`, {})
      .then(async (c) => {
        if (!live) return;
        const history = await api<Message[]>(`/conversations/${c.id}/messages`);
        if (!live) return;
        setMessages(history);
        setConversation(c.id);
      })
      .catch((e) => setError(e.message));
    return () => {
      live = false;
    };
  }, [tab, repo.status, repo.id, conversation]);
  const autoKey = "dp:sync:" + userId + ":" + repo.id;
  const [autoSync, setAutoSync] = useState(() => {
    try {
      return localStorage.getItem(autoKey) === "yes";
    } catch {
      return false;
    }
  });
  const [syncing, setSyncing] = useState(false);
  async function syncLatest() {
    setSyncing(true);
    setError("");
    try {
      await post("/repositories/" + repo.id + "/sync", {});
      await onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }
  const [memory, setMemory] = useState(false);
  const asking = Boolean(pendingQuestion);
  const sending = React.useRef(false);
  const budget = useChatBudget();
  const exhausted = budget.value?.remaining === 0;
  const composer = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => {
    const input = composer.current;
    if (input) {
      input.style.height = "auto";
      input.style.height = Math.min(160, input.scrollHeight) + "px";
    }
  }, [question, tab]);
  const transcript = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = transcript.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, tab, asking]);
  const consentKey = ["dp:gemini:v1", userId, repo.id, repo.commitSha].join(
    ":",
  );
  const [allowedKey, setAllowedKey] = useState(() => {
    try {
      return localStorage.getItem(consentKey) === "yes" ? consentKey : "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    function syncConsent(event: StorageEvent) {
      if (event.key === consentKey || event.key === null)
        setAllowedKey(event.newValue === "yes" ? consentKey : "");
    }
    window.addEventListener("storage", syncConsent);
    return () => window.removeEventListener("storage", syncConsent);
  }, [consentKey]);
  const [indexConsent, setIndexConsent] = useState(false);
  const allowed = allowedKey === consentKey;
  const canSend = !!meta && (meta.mode !== "gemini" || allowed);
  function allowSharing(value: boolean) {
    setAllowedKey(value ? consentKey : "");
    try {
      if (value) localStorage.setItem(consentKey, "yes");
      else localStorage.removeItem(consentKey);
    } catch {
      setError(
        "Browser storage unavailable. This choice only applies to the open workspace.",
      );
    }
  }
  const [bundleFocus, setBundleFocus] = useState<string>();
  const [generating, setGenerating] = useState(false);
  const changeBudget = useChatBudget("changes");
  const consentHint = meta?.mode === "gemini" && !allowed && (
    <div className="inline-consent">
      <div>
        <strong>Gemini permission required</strong>
        <p>
          Allow chat, reviews and changes for this snapshot. Matching code and
          prompts go to Google. Free-tier inputs may be used for product
          improvement.
        </p>
      </div>
      <button className="secondary" onClick={() => allowSharing(true)}>
        Enable Gemini
      </button>
    </div>
  );
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [preparing, setPreparing] = useState(false),
    [locked, setLocked] = useState(false);
  function prepareButton(
    kind: "message" | "finding",
    sourceId: string,
    fileId: string,
    path: string,
    index = 0,
  ) {
    if (
      meta?.mode !== "gemini" ||
      repo.demo ||
      !/\.(jsx?|tsx?|mjs|cjs)$/i.test(path) ||
      /\.d\.ts$/i.test(path)
    )
      return null;
    return (
      <button
        key={kind + sourceId + index}
        className="citation prepare"
        disabled={
          !allowed ||
          preparing ||
          generating ||
          changeBudget.value?.remaining === 0
        }
        onClick={async () => {
          setError("");
          setTab("changes");
          if (proposal || locked) return;
          setPreparing(true);
          try {
            setProposal(
              await post<Proposal>("/repositories/" + repo.id + "/changes", {
                kind,
                sourceId,
                fileId,
                index,
                geminiConsent: allowed,
              }),
            );
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPreparing(false);
            setBundleFocus(undefined);
            void changeBudget.update();
          }
        }}
      >
        <GitBranch size={14} />
        {proposal ? "View current change" : "Prepare change"}
      </button>
    );
  }
  function messageAction(m: Message) {
    if (repo.demo || meta?.mode !== "gemini" || m.mode !== "gemini")
      return null;
    const refs = m.citations
      ?.map((ref, index) => ({ ref, index }))
      .filter(
        (x) =>
          /\.(jsx?|tsx?|mjs|cjs)$/i.test(x.ref.path) &&
          !/\.d\.ts$/i.test(x.ref.path),
      );
    if (!refs?.length) return null;
    const { ref, index } =
      refs.find((x) => x.index === chosen[m.id]) || refs[0];
    return (
      <div className="proposal-action">
        {refs.length > 1 && !proposal && (
          <select
            aria-label="Target code for change"
            value={index}
            onChange={(e) =>
              setChosen({ ...chosen, [m.id]: Number(e.target.value) })
            }
          >
            {refs.map(({ ref, index }) => (
              <option key={index} value={index}>
                {ref.path}:{ref.startLine}–{ref.endLine}
              </option>
            ))}
          </select>
        )}
        {prepareButton("message", m.id, ref.fileId, ref.path, index)}
        {!proposal && (
          <small>
            {changeBudget.value?.remaining === 0
              ? "Proposal limit reached"
              : "1 Gemini request"}
          </small>
        )}
        <button className="citation" onClick={() => setTab("changes")}>
          Multi-file changes
        </button>
      </div>
    );
  }
  async function buildIndex() {
    if (!indexConsent) return;
    setIndexConsent(false);
    setBusy(true);
    try {
      await post("/repositories/" + repo.id + "/semantic", { consent: true });
      await onRefresh();
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function runReview() {
    if (!canSend) return;
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const result = await post<{ review: Review }>(
        `/repositories/${repo.id}/reviews`,
        { fileId: file.id, geminiConsent: meta?.mode === "gemini" && allowed },
      );
      setSelectedReview(result.review.id);
      await loadReviews();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    if (
      sending.current ||
      exhausted ||
      !conversation ||
      !canSend ||
      question.trim().length < 3
    )
      return;
    sending.current = true;
    const submitted = question;
    setPendingQuestion(submitted);
    setQuestion("");
    setFailedQuestion("");
    composer.current?.focus();
    setError("");
    try {
      const m = await post<{ user: Message; assistant: Message }>(
        `/conversations/${conversation}/messages`,
        {
          question: submitted,
          includeHistory: memory,
          geminiConsent: meta?.mode === "gemini" && allowed,
        },
      );
      setMessages((v) => [...v, m.user, m.assistant]);
    } catch (e) {
      setQuestion((draft) => draft || submitted);
      setFailedQuestion(submitted);
      setError((e as Error).message);
    } finally {
      void budget.update();
      sending.current = false;
      setPendingQuestion("");
    }
  }
  async function changeFinding(f: Finding, status: string) {
    try {
      const v = await api<Finding>(`/findings/${f.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setReview((r) =>
        r
          ? { ...r, findings: r.findings?.map((x) => (x.id === v.id ? v : x)) }
          : r,
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await api(`/repositories/${repo.id}`, { method: "DELETE" });
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setDeleteCheck(false);
    }
  }
  const findings = review?.findings || [],
    visible = findings.filter((f) => filter === "all" || f.severity === filter);
  const processing = active && ["queued", "running"].includes(active.status);
  return (
    <main className="page workspace">
      <div className="crumb">
        <button onClick={onBack}>
          <ArrowLeft size={15} /> Repositories
        </button>
        <ChevronRight size={14} />
        <span>{repo.githubName}</span>
      </div>
      <div className="workspace-title">
        <div className="repo-symbol big">
          <Github size={28} />
        </div>
        <div>
          <h1>{repo.githubName}</h1>
          <div className="workspace-meta">
            <Status status={repo.status} />
            <span>
              <GitBranch size={14} />
              {repo.branch || "pending"}
            </span>
            <span>
              <GitCommitHorizontal size={14} />
              {short(repo.commitSha)}
            </span>
            <span>{repo.demo ? "Sample repository" : repo.githubOwner}</span>
          </div>
        </div>
        <div className="workspace-actions">
          {!repo.demo && repo.status === "ready" && meta?.mode !== "openai" && (
            <button
              className="secondary"
              title="Fetch the latest default branch. A new commit starts a new chat and needs fresh Gemini consent."
              disabled={
                syncing ||
                busy ||
                asking ||
                preparing ||
                generating ||
                locked ||
                !!question
              }
              onClick={() => void syncLatest()}
            >
              <RefreshCw size={15} /> {syncing ? "Syncing…" : "Sync latest"}
            </button>
          )}
          {!repo.demo && (
            <a
              className="secondary"
              href={repo.sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={15} /> GitHub
            </a>
          )}
          <button
            className="icon-btn danger"
            title="Remove from DevPilot only"
            aria-label="Remove from DevPilot"
            onClick={() => setDeleteCheck(true)}
          >
            <Trash2 size={18} />
          </button>
        </div>
      </div>
      <ErrorNotice message={error} onClose={() => setError("")} />
      {!repo.demo && meta?.mode !== "openai" && repo.status === "ready" && (
        <label className="remember sync-choice">
          <input
            type="checkbox"
            checked={autoSync}
            onChange={(e) => {
              try {
                localStorage.setItem(autoKey, e.target.checked ? "yes" : "no");
                setAutoSync(e.target.checked);
              } catch {
                setError("Unable to save the sync setting. Use Sync latest.");
              }
            }}
          />
          Sync on open · A new commit starts a fresh chat and resets Gemini
          consent. Previous PRs stay in history.
        </label>
      )}
      {repo.syncError ? (
        <ErrorNotice
          message={"Sync failed. Kept the previous snapshot. " + repo.syncError}
        />
      ) : (
        repo.lastSyncAt && (
          <p className="sync-time">
            Last synced {new Date(repo.lastSyncAt).toLocaleString()}
          </p>
        )
      )}
      {repo.status !== "ready" ? (
        <div className="empty big-empty">
          <div className="empty-icon">
            {repo.status === "failed" ? (
              <AlertTriangle size={30} />
            ) : (
              <LoaderCircle className="spin" size={30} />
            )}
          </div>
          <h2>
            {repo.status === "failed"
              ? "Repository import failed"
              : repo.status === "syncing"
                ? "Syncing the latest GitHub snapshot"
                : repo.status === "building"
                  ? "Building semantic index"
                  : "Indexing your repository"}
          </h2>
          <p>
            {repo.error ||
              "Fetching and preparing bounded source files. You can leave this page and return later."}
          </p>
          <div className="progress wide">
            <i
              style={{
                width: `${repo.status === "building" ? repo.semanticProgress : repo.progress}%`,
              }}
            />
          </div>
          <span className="muted">
            {repo.status === "building" ? repo.semanticProgress : repo.progress}
            %
          </span>
        </div>
      ) : (
        <>
          {meta?.mode === "gemini" && (
            <div className="sharing-choice">
              <label>
                <input
                  type="checkbox"
                  checked={allowed}
                  onChange={(e) => allowSharing(e.target.checked)}
                />
                Allow Gemini for this snapshot on this browser
              </label>
              {allowed ? (
                <small>
                  Enabled for chat, reviews and change proposals. Uncheck to
                  revoke.
                </small>
              ) : (
                <small>
                  Share questions, matching code, review excerpts, suggestions
                  with surrounding source, and optional chat history with
                  Google. Free-tier inputs may be used for product improvement.
                  Only share authorized, non-sensitive code.
                </small>
              )}
            </div>
          )}
          <div className="tabs">
            <button
              className={tab === "review" ? "active" : ""}
              onClick={() => setTab("review")}
            >
              <ScanLine size={18} /> Code review
            </button>
            <button
              className={tab === "chat" ? "active" : ""}
              onClick={() => setTab("chat")}
            >
              <MessageSquare size={18} /> Repository assistant
            </button>
            <button
              className={tab === "history" ? "active" : ""}
              onClick={() => setTab("history")}
            >
              <Clock3 size={18} /> Review history
            </button>
            {meta?.mode === "gemini" && !repo.demo && (
              <button
                className={tab === "changes" ? "active" : ""}
                onClick={() => setTab("changes")}
              >
                <GitBranch size={18} /> Changes {proposal ? "· 1" : ""}
              </button>
            )}
            {!repo.demo && (
              <button
                className={tab === "pulls" ? "active" : ""}
                onClick={() => setTab("pulls")}
              >
                <GitBranch size={18} /> Pull requests
              </button>
            )}
          </div>
          {tab === "pulls" && !repo.demo && (
            <Pulls
              canShare={allowed && meta?.mode==="gemini"}
              appEnabled={!!meta?.githubApp}
              id={repo.id}
              repo={repo.githubOwner + "/" + repo.githubName}
              branch={repo.branch!}
              request={api}
              focus={bundleFocus || proposal?.proposalId}
            />
          )}
          <div hidden={tab !== "changes"}>
            {proposal ? (
              <ChangePanel
                repo={repo.githubOwner + "/" + repo.githubName}
                base={repo.commitSha!}
                proposal={proposal}
                openPulls={() => {
                  setBundleFocus(undefined);
                  setTab("pulls");
                }}
                discard={() => {
                  setProposal(null);
                  setTab("chat");
                }}
                lock={setLocked}
              />
            ) : preparing ? (
              <div className="empty compact" role="status">
                Preparing a proposed edit…
              </div>
            ) : null}
            {meta?.mode === "gemini" && !repo.demo && !preparing && !locked && (
              <>
                {tab === "changes" && consentHint}
                <BundleBuilder
                  files={files}
                  snapshot={repo.commitSha!}
                  enabled={allowed}
                  busy={generating}
                  usage={changeBudget.value}
                  post={(body) =>
                    post<{ id: string }>(
                      "/repositories/" + repo.id + "/bundles",
                      body,
                    )
                  }
                  onBusy={(v) => {
                    setGenerating(v);
                    if (!v) void changeBudget.update();
                  }}
                  onCreated={(id) => {
                    setBundleFocus(id);
                    setTab("pulls");
                  }}
                />
              </>
            )}
          </div>
          {tab === "review" && consentHint}
          {tab === "review" && (
            <div className="workspace-grid">
              <aside className="file-panel">
                <div className="panel-heading">
                  <FolderGit2 size={17} /> Files <small>{files.length}</small>
                </div>
                <div className="search file-search">
                  <Search size={15} />
                  <input
                    placeholder="Filter files"
                    aria-label="Filter source files"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                {files
                  .filter((f) =>
                    f.path.toLowerCase().includes(query.toLowerCase()),
                  )
                  .map((f) => (
                    <button
                      key={f.id}
                      title={f.path}
                      className={
                        "file-item " + (file?.id === f.id ? "selected" : "")
                      }
                      onClick={() => void loadFile(f.id)}
                    >
                      <FileCode2 size={16} />
                      <span>{f.path}</span>
                    </button>
                  ))}
              </aside>
              <CodeView file={file} range={range} />
              <section className="findings-panel">
                <div className="panel-heading">
                  <ShieldCheck size={17} /> Findings{" "}
                  <small>{findings.length}</small>
                </div>
                <div className="findings-actions">
                  <button
                    className="primary full"
                    onClick={() => void runReview()}
                    disabled={!canSend || !file || busy || !!processing}
                  >
                    {busy || processing ? (
                      <LoaderCircle size={17} className="spin" />
                    ) : (
                      <ScanLine size={17} />
                    )}{" "}
                    {processing ? "Review running" : "Run review"}
                  </button>
                  <span className="mode-text">
                    {meta?.mode === "openai" || meta?.mode === "gemini"
                      ? "Static checks + configured LLM"
                      : "Deterministic static checks · Demo"}
                  </span>
                  <select
                    aria-label="Filter findings severity"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="all">All severities</option>
                    {["high", "medium", "low", "info"].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </div>
                {review?.status === "failed" ? (
                  <div className="empty compact">
                    <AlertTriangle />{" "}
                    {review.error || "Review failed. Try again."}
                  </div>
                ) : visible.length ? (
                  visible.map((f) => (
                    <article key={f.id} className="finding">
                      <button
                        className="finding-link"
                        onClick={() => setRange([f.startLine, f.endLine])}
                      >
                        <span className={"severity " + f.severity}>
                          {f.severity}
                        </span>
                        <span className="muted">
                          L{f.startLine}–{f.endLine}
                        </span>
                        <ChevronRight size={15} />
                      </button>
                      <h3>{f.title}</h3>
                      <p>{f.explanation}</p>
                      <details>
                        <summary>Suggested fix</summary>
                        <p>{f.suggestion}</p>
                        <pre>{f.evidence}</pre>
                        {review &&
                          prepareButton(
                            "finding",
                            f.id,
                            review.fileId,
                            review.filePath,
                          )}
                      </details>
                      <select
                        aria-label={`Status of ${f.title}`}
                        value={f.status}
                        onChange={(e) => void changeFinding(f, e.target.value)}
                      >
                        <option>open</option>
                        <option>resolved</option>
                        <option>dismissed</option>
                      </select>
                    </article>
                  ))
                ) : (
                  <div className="empty compact">
                    <ShieldCheck size={25} />
                    <h3>
                      {review?.status === "completed"
                        ? "No matching findings"
                        : "Inspect a file"}
                    </h3>
                    <p>
                      {review?.status === "completed"
                        ? "A clean report is not a security guarantee."
                        : "Run a review on the selected source file."}
                    </p>
                  </div>
                )}
              </section>
            </div>
          )}
          {tab === "chat" && (
            <div className="chat-layout">
              <div className="chat-panel">
                <div className="panel-heading">
                  <Sparkles size={19} /> Repository assistant{" "}
                  <small>
                    {meta?.mode === "openai" || meta?.mode === "gemini"
                      ? "Live provider"
                      : "Demo retrieval"}
                  </small>
                </div>
                {meta?.mode === "gemini" && (
                  <section className="semantic-bar" aria-live="polite">
                    <div>
                      <strong>
                        {repo.semantic === "ready"
                          ? "Hybrid search · " +
                            repo.semanticCount +
                            " excerpts"
                          : "Keyword search"}
                      </strong>
                      <p>
                        {repo.semanticError ||
                          (repo.semantic === "ready"
                            ? "Gemini embeddings + keyword matches"
                            : "Index this snapshot to find code by meaning.")}
                      </p>
                    </div>
                    <label className="index-consent">
                      <input
                        type="checkbox"
                        checked={indexConsent}
                        onChange={(e) => setIndexConsent(e.target.checked)}
                      />{" "}
                      Send all eligible files to Gemini for this index build.
                      Uses embedding quota. Free-tier data may be used for
                      product improvement.
                    </label>
                    <button
                      disabled={busy || !indexConsent}
                      className="secondary"
                      onClick={() => void buildIndex()}
                    >
                      {repo.semantic === "ready"
                        ? "Rebuild index"
                        : "Enable semantic search"}
                    </button>
                  </section>
                )}
                <div
                  className="chat-messages"
                  ref={transcript}
                  aria-live="polite"
                >
                  {!messages.length && !asking && !failedQuestion && (
                    <div className="chat-empty">
                      <div className="empty-icon">
                        <MessageSquare size={27} />
                      </div>
                      <h2>Explore {repo.githubName}</h2>
                      <p>
                        Find relevant source, routes, functions and file
                        references.
                      </p>
                      {(repo.demo
                        ? [
                            "Where is the calculate route?",
                            "How does getUser work?",
                            "Where is the database query?",
                          ]
                        : [
                            "How does this project start?",
                            "Where are API requests made?",
                            "How does data reach the UI?",
                          ]
                      ).map((q) => (
                        <button
                          className="suggestion"
                          key={q}
                          onClick={() => setQuestion(q)}
                        >
                          {q}
                          <ArrowRight size={15} />
                        </button>
                      ))}
                    </div>
                  )}
                  {messages.map((m) => (
                    <div key={m.id} className={"message " + m.role}>
                      <div className="message-name">
                        {m.role === "assistant" ? (
                          <>
                            <Sparkles size={15} /> DevPilot ·{" "}
                            {m.mode === "gemini"
                              ? m.retrieval === "lines"
                                ? "Gemini · Selected lines"
                                : m.retrieval === "hybrid"
                                  ? "Gemini · Hybrid"
                                  : "Gemini · Keyword"
                              : m.mode === "openai"
                                ? "AI"
                                : "Demo retrieval"}
                          </>
                        ) : (
                          "You"
                        )}
                      </div>
                      <div className="message-body">
                        {m.role === "assistant" && m.mode !== "demo" ? (
                          <AnswerText text={m.content} />
                        ) : (
                          m.content
                        )}
                      </div>
                      {!!m.citations?.length && (
                        <div className="source-label">Sources</div>
                      )}
                      {m.citations?.map((c, i) => (
                        <button
                          key={i}
                          className="citation"
                          onClick={() => {
                            setTab("review");
                            void loadFile(c.fileId, [c.startLine, c.endLine]);
                          }}
                        >
                          <FileCode2 size={14} />
                          {c.path}:{c.startLine}–{c.endLine}
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                      {messageAction(m)}
                      {!!m.related?.length && (
                        <div className="source-label">
                          Other code matches · check relevance
                        </div>
                      )}
                      {m.related?.map((c, i) => (
                        <button
                          key={"extra" + i}
                          className="citation"
                          onClick={() => {
                            setTab("review");
                            void loadFile(c.fileId, [c.startLine, c.endLine]);
                          }}
                        >
                          <FileCode2 size={14} />
                          {c.path}:{c.startLine}–{c.endLine}
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                    </div>
                  ))}
                  {(asking || failedQuestion) && (
                    <div className="message user">
                      <div className="message-name">
                        {asking
                          ? "You · Sending…"
                          : "Send failed · check before retrying"}
                      </div>
                      <div className="message-body">
                        {pendingQuestion || failedQuestion}
                      </div>
                      {failedQuestion && !question && (
                        <button
                          className="citation"
                          onClick={() => {
                            setQuestion(failedQuestion);
                            composer.current?.focus();
                          }}
                        >
                          Restore question
                        </button>
                      )}
                    </div>
                  )}
                  {asking && (
                    <div className="message assistant">
                      <LoaderCircle size={16} className="spin" /> Finding
                      relevant excerpts…
                    </div>
                  )}
                </div>
                {meta?.mode === "gemini" && (
                  <label className="remember">
                    <input
                      type="checkbox"
                      checked={memory}
                      onChange={(e) => setMemory(e.target.checked)}
                    />{" "}
                    Include up to 4 previous messages for follow-ups
                  </label>
                )}
                {consentHint}
                {canSend && !asking && (
                  <div className="send-help" role="status">
                    {exhausted
                      ? "Daily chat allowance used. Your draft stays here until reset while this tab is open."
                      : !conversation
                        ? "Waiting for a conversation. If this persists, check the error above."
                        : question.length > 0 && question.trim().length < 3
                          ? "Enter at least 3 non-space characters."
                          : ""}
                  </div>
                )}
                <div className="composer-meta">
                  <BudgetReadout budget={budget} />
                  <small>
                    Shift + Enter for a new line · {question.length}/1000
                  </small>
                </div>
                {failedQuestion && error && (
                  <div className="send-error">{error}</div>
                )}
                <form className="chat-form" onSubmit={ask}>
                  <textarea
                    rows={1}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        if (!e.repeat) e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    ref={composer}
                    autoComplete="off"
                    aria-label="Ask a repository question"
                    placeholder="Ask a question or start with src/App.jsx:33-72"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    maxLength={1000}
                  />
                  <button
                    className="primary"
                    disabled={
                      !canSend ||
                      exhausted ||
                      asking ||
                      !conversation ||
                      question.trim().length < 3
                    }
                    aria-label="Send question"
                  >
                    <Send size={18} />
                  </button>
                </form>
                <div className="chat-disclaimer">
                  {meta?.mode === "openai" || meta?.mode === "gemini"
                    ? "AI responses are advisory. Verify linked source."
                    : "Demo mode returns matched source excerpts, not generated AI answers."}
                </div>
              </div>
              <aside className="context-panel">
                <div className="panel-heading">
                  <FolderGit2 size={17} /> Context
                </div>
                <h3>{repo.githubName}</h3>
                <p className="context-mode">
                  {repo.semantic === "ready"
                    ? repo.semanticCount + " indexed excerpts"
                    : "Source files"}
                </p>
                <p>{repo.fileCount} indexed files</p>
                <p>
                  Snapshot <code>{short(repo.commitSha)}</code>
                </p>
                <div className="notice">
                  <ShieldCheck size={18} /> Open a source reference to inspect
                  the original lines.
                </div>
              </aside>
            </div>
          )}
          {tab === "history" && (
            <div className="history-panel">
              <div className="panel-heading">
                <Clock3 size={18} /> Review history
              </div>
              {reviews.length ? (
                reviews.map((r) => (
                  <button
                    key={r.id}
                    className="history-row"
                    onClick={() => {
                      setTab("review");
                      void loadFile(r.fileId).then(() =>
                        setSelectedReview(r.id),
                      );
                    }}
                  >
                    <FileCode2 size={18} />
                    <div>
                      <strong>{r.filePath}</strong>
                      <small>
                        {formatDate(r.createdAt)} ·{" "}
                        {r.mode === "gemini"
                          ? "Gemini + static"
                          : r.mode === "openai"
                            ? "AI + static"
                            : "Static demo"}
                      </small>
                    </div>
                    <span>{r.findingCount} findings</span>
                    <Status status={r.status} />
                    <ChevronRight size={18} />
                  </button>
                ))
              ) : (
                <div className="empty compact">
                  No reviews yet. Run your first review from the code workspace.
                </div>
              )}
            </div>
          )}
        </>
      )}
      {deleteCheck && (
        <div className="modal-backdrop">
          <section className="modal" role="dialog" aria-modal="true">
            <h2>Remove from DevPilot?</h2>
            <p>
              This removes indexed files, proposals, reviews and chat history.
              GitHub branches and PRs stay on GitHub. It does not delete
              anything on GitHub.
            </p>
            <div className="dialog-actions">
              <button
                className="secondary"
                onClick={() => setDeleteCheck(false)}
              >
                Cancel
              </button>
              <button
                className="danger-btn"
                disabled={busy}
                onClick={() => void remove()}
              >
                Delete repository
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
function App() {
  const [light, setLight] = useState(() => {
    try {
      return localStorage.getItem("dp:theme") === "light";
    } catch {
      return false;
    }
  });
  React.useLayoutEffect(() => {
    const theme = light ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", light ? "#f5f7fc" : "#101119");
    try {
      localStorage.setItem("dp:theme", theme);
    } catch {}
  }, [light]);
  const [user, setUser] = useState<User | null>(null),
    [meta, setMeta] = useState<Meta | null>(null),
    [boot, setBoot] = useState(true),
    [repos, setRepos] = useState<Repo[]>([]),
    [loading, setLoading] = useState(true),
    [selected, setSelected] = useState<string | null>(null),
    [importing, setImporting] = useState(false),
    [error, setError] = useState(""),
    [mobile, setMobile] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setRepos(await api<Repo[]>("/repositories"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    api<Meta>("/meta")
      .then(setMeta)
      .catch(() => {});
    api<User>("/me")
      .then(setUser)
      .catch(() => {})
      .finally(() => setBoot(false));
  }, []);
  useEffect(() => {
    if (!user) return;
    void refresh();
  }, [user, refresh]);
  const repositoryBusy = repos.some((r) =>
    ["queued", "indexing", "building", "syncing"].includes(r.status),
  );
  useEffect(() => {
    if (!user) return;
    const poll = () => {
      if (!document.hidden) void refresh();
    };
    const t = setInterval(poll, repositoryBusy ? 2000 : 30000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [user, refresh, repositoryBusy]);
  const repo = repos.find((r) => r.id === selected);
  async function openRepo(r: Repo) {
    if (selected === r.id) return;
    let auto = false;
    try {
      auto = localStorage.getItem("dp:sync:" + user?.id + ":" + r.id) === "yes";
    } catch {}
    if (
      auto &&
      !r.demo &&
      r.status === "ready" &&
      meta?.mode !== "openai" &&
      (!r.lastSyncAt || Date.now() - Date.parse(r.lastSyncAt) > 60000)
    ) {
      try {
        await post("/repositories/" + r.id + "/sync", {});
        await refresh();
      } catch (e) {
        setError((e as Error).message);
      }
    }
    setSelected(r.id);
  }
  async function importRepo(url: string, demo: boolean) {
    const r = await post<{ repository: Repo }>("/repositories", {
      url,
      demo,
      consent: true,
    });
    setRepos((v) => [r.repository, ...v]);
    setImporting(false);
    setSelected(r.repository.id);
    await refresh();
  }
  async function logout() {
    try {
      await post("/auth/logout", {});
      setUser(null);
      setSelected(null);
      setRepos([]);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (boot)
    return (
      <div className="loading-screen">
        <Brand />
        <LoaderCircle className="spin" size={26} />
      </div>
    );
  if (!user)
    return (
      <Auth
        onAuth={(u) => {
          setUser(u);
          setLoading(true);
        }}
        meta={meta}
      />
    );
  return (
    <div className="app-shell">
      {mobile && (
        <button
          className="mobile-scrim"
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
        />
      )}
      <aside className={"sidebar " + (mobile ? "mobile-open" : "")}>
        <Brand />
        <div className="sidebar-label">WORKSPACE</div>
        <button
          className={"nav-item " + (!selected ? "active" : "")}
          onClick={() => {
            setSelected(null);
            setMobile(false);
          }}
        >
          <LayoutDashboard size={19} /> Overview
        </button>
        <button
          className="nav-item"
          onClick={() => {
            setImporting(true);
            setMobile(false);
          }}
        >
          <Plus size={19} /> Import repository
        </button>
        <button
          className="nav-item"
          onClick={() => {
            setMobile(false);
            setSelected(null);
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLInputElement>(
                  '[aria-label="Search repositories"]',
                )
                ?.focus(),
            );
          }}
        >
          <Search size={19} /> Find repository
        </button>
        <div className="sidebar-label repo-label">
          REPOSITORIES <span>{repos.length}</span>
        </div>
        {repos.map((r) => (
          <button
            className={"nav-item small " + (selected === r.id ? "active" : "")}
            key={r.id}
            onClick={() => {
              void openRepo(r);
              setMobile(false);
            }}
          >
            <FolderGit2 size={17} />
            <span>{r.githubName}</span>
            <i title={r.status} className={"repo-dot " + r.status} />
          </button>
        ))}
        <div className="sidebar-bottom">
          <div className="environment">
            <span className="tiny-dot" />
            <div>
              <strong>
                {meta?.mode === "openai" || meta?.mode === "gemini"
                  ? "AI enabled"
                  : "Demo mode"}
              </strong>
              <small>
                {meta?.storage === "mongodb" ? "MongoDB" : "Local storage"} ·{" "}
                {meta?.queue === "redis" ? "Redis queue" : "Local queue"}
              </small>
            </div>
          </div>
          <div className="user-row">
            <span className="avatar">
              {user.email.slice(0, 2).toUpperCase()}
            </span>
            <div>
              <strong>{user.email.split("@")[0]}</strong>
              <small>{user.email}</small>
            </div>
            <button
              className="icon-btn"
              title="Sign out"
              aria-label="Sign out"
              onClick={() => void logout()}
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-area">
        <header className="topbar">
          <button
            className="icon-btn mobile-toggle"
            aria-label="Open navigation"
            onClick={() => setMobile(!mobile)}
          >
            <Menu />
          </button>
          <div className="topbar-path">
            <span>Workspace</span>
            <ChevronRight size={15} />
            <strong>{repo?.githubName || "Overview"}</strong>
          </div>
          <div className="topbar-right">
            <button
              className="icon-btn"
              aria-label={light ? "Use dark theme" : "Use light theme"}
              onClick={() => setLight(!light)}
            >
              {light ? <Moon size={18} /> : <Sun size={18} />}
            </button>
            <span className="top-tag">
              <span className="tiny-dot" />
              {meta?.mode === "openai" || meta?.mode === "gemini"
                ? meta?.mode === "gemini"
                  ? "Gemini · v" + (meta.version || "unknown")
                  : "Live AI configured"
                : "Demo environment"}
            </span>
            <button
              className="icon-btn"
              aria-label="Refresh repositories"
              onClick={() => void refresh()}
            >
              <RefreshCw size={18} />
            </button>
          </div>
        </header>
        <ErrorNotice message={error} onClose={() => setError("")} />
        {!repo && githubResult && (
          <p className="github-result" role="status">
            {githubMessages[githubResult]}
          </p>
        )}
        {!repo && meta?.githubApp && <GithubAccount />}
        {repo ? (
          <Workspace
            key={user.id + repo.id + (repo.commitSha || "")}
            userId={user.id}
            repo={repo}
            meta={meta}
            onBack={() => setSelected(null)}
            onRefresh={refresh}
            onDeleted={() => {
              setSelected(null);
              void refresh();
            }}
          />
        ) : (
          <Dashboard
            repos={repos}
            loading={loading}
            onOpen={(r) => void openRepo(r)}
            onImport={() => setImporting(true)}
          />
        )}
      </div>
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImport={importRepo}
          meta={meta}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
