import { ActionRuns, Checks, type Workflows, type CheckReport } from "./Checks";
import { useState, useEffect } from "react";
import { GitPullRequest, Github, ExternalLink, History } from "lucide-react";
import type { Proposal } from "./ChangePanel";
type Stage = {
  workflows?: Workflows;
  draft?: boolean;
  checkedAt?: string;
  status: string;
  number?: number;
  sha: string;
};
type DisplayEdit = Proposal & {
  repairs?: Pick<Proposal, "first" | "last" | "replacement" | "before">[];
};
type Row = {
  parentId?: string;
  repairMethod?: string;
  validation?: CheckReport;
  checkHistory?: CheckReport[];
  id: string;
  createdAt: string;
  kind: string;
  edit?: DisplayEdit;
  edits?: { fileId: string; edit: DisplayEdit }[];
  selection?: string[];
  snapshot: string;
  verifiedAt?: string;
  forward?: Stage;
  undo?: Stage;
};
type Data = {
  helperOnline?: boolean;
  checksEnabled?: boolean;
  snapshot?: string;
  viaApp?: boolean;
  login: string | null;
  rows: Row[];
};
type Request = <T>(url: string, options?: RequestInit) => Promise<T>;
export function Pulls({
  appEnabled,
  canShare,
  request,
  id,
  repo,
  branch,
  focus,
}: {
  appEnabled: boolean;
  canShare: boolean;
  request: Request;
  id: string;
  repo: string;
  branch: string;
  focus?: string;
}) {
  const trusted =
    location.protocol === "https:" ||
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const base = "/repositories/" + id + "/pulls";
  const [account, setAccount] = useState<{
    login: string | null;
    install: string;
  } | null>(null);
  useEffect(() => {
    if (appEnabled)
      request<{ login: string | null; install: string }>("/github")
        .then(setAccount)
        .catch((e) => setError(e.message));
  }, [appEnabled, request]);
  const [data, setData] = useState<Data>({ login: null, rows: [] }),
    [selected, setSelected] = useState(focus),
    [token, setToken] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [approved, setApproved] = useState(false);
  useEffect(() => {
    let live = true;
    request<Data>(base)
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [base, request]);
  const row = data.rows.find((x) => x.id === selected) || data.rows[0];
  const stage = row?.forward;
  const [choice, setChoice] = useState<{ id: string; ids: string[] }>();
  const [query, setQuery] = useState("");
  const items =
    row?.edits || (row?.edit ? [{ edit: row.edit, fileId: row.id }] : []);
  const ids =
    !stage?.sha && choice && choice.id === row?.id
      ? choice.ids
      : row?.selection || items.map((x) => x.fileId);
  const included = items.filter((x) => ids.includes(x.fileId));
  const sameSelection =
    !row?.edits ||
    (ids.length === row.selection?.length &&
      ids.every((id) => row.selection?.includes(id)));
  const verified = !!row?.verifiedAt && sameSelection;
  const report = row?.validation;
  const validating =
    report?.status === "queued" || report?.status === "running";
  const matched =
    !!report &&
    report.snapshot === row.snapshot &&
    report.paths.length === included.length &&
    report.paths.every((p, i) => p === included[i].edit.path);
  const checkedForPublication =
    matched &&
    report.baseline?.length === 5 &&
    report.checks.length === 5 &&
    report.status === "passed" &&
    !!report.expires &&
    report.expires > Date.now();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!report?.expires || report.expires <= Date.now()) return;
    const t = setTimeout(
      () => tick((n) => n + 1),
      report.expires - Date.now() + 100,
    );
    return () => clearTimeout(t);
  }, [report?.expires]);
  useEffect(() => {
    if (!validating || busy) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const result = await request<Data>(base);
        if (live) {
          setData(result);
          setError("");
        }
      } catch {
        if (live) setData((d) => ({ ...d }));
        if (live)
          setError(
            "Unable to refresh checks. Reopen Pull requests to see the latest report.",
          );
      }
    }, 3000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [base, request, validating, busy, data]);
  const [helper, setHelper] = useState<boolean>();
  useEffect(() => {
    if (!row || validating || row.forward?.number) return;
    let live = true;
    async function ping() {
      if (document.visibilityState === "hidden") return;
      try {
        const v = await request<{ online: boolean }>(base + "/helper");
        if (live) setHelper(v.online);
      } catch {
        if (live) setHelper(false);
      }
    }
    const timer = setInterval(ping, 8000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [base, row?.id, validating, request]);
  async function repair(method: "local" | "gemini", previewId?: string) {
    if (!report) return;
    setApproved(false);
    setBusy(true);
    setError("");
    try {
      const revised = await request<Row>(base + "/" + row.id + "/repair", {
        method: "POST",
        body: JSON.stringify({
          method,
          previewId,
          reportId: report.id,
          ...(row.edits ? { selection: ids } : {}),
          ...(method === "gemini"
            ? { geminiConsent: canShare, shareFiles: true }
            : {}),
        }),
      });
      setData((d) => ({
        ...d,
        rows: [revised, ...d.rows.filter((r) => r.id !== revised.id)],
      }));
      setChoice(undefined);
      setQuery("");
      setSelected(revised.id);
      if (previewId && revised.edits) {
        const selection = revised.edits.map((entry) => entry.fileId);
        const url = base + "/" + revised.id;
        const verifiedRow = await request<Row>(url, {
          method: "POST",
          body: JSON.stringify({ action: "verify", selection }),
        });
        setData((d) => ({
          ...d,
          rows: d.rows.map((x) => (x.id === verifiedRow.id ? verifiedRow : x)),
        }));
        const queued = await request<Row>(url + "/validate", {
          method: "POST",
          body: JSON.stringify({ trusted: true, selection }),
        });
        setData((d) => ({
          ...d,
          rows: d.rows.map((x) => (x.id === queued.id ? queued : x)),
        }));
      }
      requestAnimationFrame(() =>
        document
          .querySelector(previewId ? ".checks-panel" : ".pr-grid article")
          ?.scrollIntoView({ block: "start" }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function validate() {
    setBusy(true);
    setApproved(false);
    setError("");
    try {
      if (!verified) {
        const result = await request<Row>(base + "/" + row.id, {
          method: "POST",
          body: JSON.stringify({
            action: "verify",
            ...(row.edits ? { selection: ids } : {}),
          }),
        });
        setData((d) => ({
          ...d,
          rows: d.rows.map((x) => (x.id === row.id ? result : x)),
        }));
      }
      const next = await request<Row>(base + "/" + row.id + "/validate", {
        method: "POST",
        body: JSON.stringify({
          trusted: true,
          ...(row.edits ? { selection: ids } : {}),
        }),
      });
      setData((d) => ({
        ...d,
        rows: d.rows.map((x) => (x.id === next.id ? next : x)),
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const shown = data.rows.filter((r) =>
    [
      r.edit?.path,
      ...(r.edits || []).map((x) => x.edit.path),
      r.snapshot,
      r.forward?.number ? "#" + r.forward.number : "",
      r.forward?.status,
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  async function downloadPatch() {
    setBusy(true);
    setError("");
    try {
      const { patch } = await request<{ patch: string }>(
        base + "/" + row.id + "/patch",
        {
          method: "POST",
          body: JSON.stringify(row.edits ? { selection: ids } : {}),
        },
      );
      const url = URL.createObjectURL(
        new Blob([patch], { type: "text/plain" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "devpilot-" + row.id.slice(0, 8) + ".patch";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const archived = !!row && !!data.snapshot && row.snapshot !== data.snapshot;
  useEffect(() => {
    if (
      !row ||
      !data.login ||
      busy ||
      approved ||
      error ||
      !(stage?.status === "open" || row.undo?.status === "open")
    )
      return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void run("refresh");
    }, 90000);
    return () => clearInterval(timer);
  }, [row, data.login, busy, approved, error]);
  const operation = stage?.number
    ? stage.status === "merged"
      ? "revert"
      : stage.status === "open"
        ? "close"
        : null
    : "publish";
  const link = "https://github.com/" + repo;
  const [duplicate,setDuplicate]=useState<{key:string;number:number}>();
  const currentKey=JSON.stringify([base,row?.id,ids,report?.id]);
  const existing=duplicate?.key===currentKey?duplicate.number:undefined;
  async function run(action: string) {
    setBusy(true);
    setError("");
    setApproved(false);
    const auth =
      action === "app" || action === "connect" || action === "disconnect";
    try {
      const payload = auth
        ? action === "connect"
          ? { token }
          : {}
        : {
            action,
            approved,
            ...(row.edits && ["verify", "publish"].includes(action)
              ? { selection: ids }
              : {}),
          };
      setToken("");
      const value = await request<Row & { login?: string }>(
        base + "/" + (auth ? action : row.id),
        { method: "POST", body: JSON.stringify(payload) },
      );
      setData((d) =>
        auth
          ? { ...d, login: value.login || null, viaApp: action === "app" }
          : { ...d, rows: d.rows.map((r) => (r.id === row.id ? value : r)) },
      );
    } catch (e) {
      const number=(e as {duplicatePR?:number}).duplicatePR;
      if(action==="publish" && number){ setDuplicate({key:currentKey,number});return; }
      setError((e as Error).message);
      try {
        setData(await request<Data>(base));
      } catch {}
    } finally {
      setBusy(false);
    }
  }
  const refLink = (st: Stage, label: string) => (
    <a
      className="secondary"
      target="_blank"
      rel="noreferrer"
      href={link + (st.number ? "/pull/" + st.number : "/commit/" + st.sha)}
    >
      {label} {st.number ? "#" + st.number : st.sha.slice(0, 7)} ·{" "}
      {st.draft && st.status === "open" ? "draft" : st.status}{" "}
      <ExternalLink size={14} />
    </a>
  );
  return (
    <section className="pull-area">
      <div className="change-box">
        <header>
          <strong>
            <Github size={18} /> {repo}
          </strong>
          {data.login ? (
            <>
              <span className="connected">
                Connected as @{data.login}
                {data.viaApp ? " · GitHub App" : " · Temporary token"}
              </span>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => run("disconnect")}
              >
                Disconnect
              </button>
            </>
          ) : (
            <span className="muted">GitHub disconnected</span>
          )}
        </header>
        {account && !data.viaApp && (
          <div className="app-connect">
            {account.login ? (
              <>
                <p>
                  Use the GitHub App as @{account.login} for {repo}. Connection
                  survives API restarts.
                </p>
                <div className="edit-actions">
                  <button
                    disabled={busy || !trusted}
                    className="primary"
                    onClick={() => run("app")}
                  >
                    Connect repository
                  </button>
                  <a
                    className="secondary"
                    target="_blank"
                    rel="noreferrer"
                    href={account.install}
                  >
                    Install GitHub App ↗
                  </a>
                </div>
              </>
            ) : (
              <p>
                Link GitHub from Overview to enable automatic token renewal.
              </p>
            )}
          </div>
        )}
        {!data.login && (
          <>
            <p>
              Connect your own public repository without a local clone. Use a
              short-lived{" "}
              <a
                target="_blank"
                rel="noreferrer"
                href="https://github.com/settings/personal-access-tokens/new"
              >
                fine-grained token ↗
              </a>{" "}
              for this repository only. Grant Contents and Pull requests read
              and write.
            </p>
            {!trusted && (
              <p role="alert">
                Open DevPilot on localhost or HTTPS to connect.
              </p>
            )}
            <div className="edit-actions">
              <input
                disabled={!trusted}
                aria-label="GitHub token"
                type="password"
                autoComplete="off"
                placeholder="Fine-grained GitHub token"
                value={token}
                onChange={(e) => setToken(e.target.value.trim())}
              />
              <button
                className="primary"
                disabled={!trusted || !token || busy}
                onClick={() => run("connect")}
              >
                Connect GitHub
              </button>
            </div>
            <small>
              Use only on trusted localhost or HTTPS. The API keeps your token
              in memory for up to one hour. Disconnect to forget it.
            </small>
          </>
        )}
        {busy && <p role="status">Working with GitHub… Keep this tab open.</p>}
        {error && !row && <p role="alert">{error}</p>}
      </div>
      <div className="pr-grid">
        <aside className="change-box">
          <strong>
            <History size={17} /> Proposal history · {data.rows.length}
          </strong>
          <input
            className="history-search"
            type="search"
            placeholder="File, commit or PR number"
            aria-label="Search proposals"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!shown.length && query && <p>No matching proposals</p>}
          {shown.map((r) => (
            <button
              key={r.id}
              disabled={busy}
              aria-pressed={row.id === r.id}
              onClick={() => {
                setSelected(r.id);
                setChoice(undefined);
                setApproved(false);
                setError("");
              }}
            >
              <b>
                {r.parentId ? "Fix · " : ""}
                {r.edits
                  ? r.edits.length +
                    " files · " +
                    r.edits.map((x) => x.edit.path).join(", ")
                  : r.edit?.path + " · L" + r.edit?.first + "–" + r.edit?.last}
              </b>
              <small>
                {r.undo
                  ? "Revert · " + r.undo.status
                  : r.forward?.status ||
                    (r.validation
                      ? "Checks · " + r.validation.status
                      : r.verifiedAt
                        ? "Snapshot verified"
                        : "Proposed")}{" "}
                · {new Date(r.createdAt).toLocaleString()}
              </small>
            </button>
          ))}
        </aside>
        {!row ? (
          <div className="change-box">
            <h3>Start with a suggestion</h3>
            <p>
              Open Changes for a multi-file request or choose Prepare change on
              a cited answer or a review finding. New proposals will appear
              here.
            </p>
          </div>
        ) : (
          <article className="change-box" key={row.id}>
            <header>
              <strong>
                {row.edits
                  ? (row.parentId ? "Revised · " : "Change set · ") +
                    included.length +
                    " / " +
                    items.length +
                    " selected"
                  : row.edit?.path}
              </strong>
              <span>
                {row.parentId
                  ? "Correction"
                  : row.edits
                    ? "Multi-file"
                    : row.kind === "message"
                      ? "Assistant"
                      : "Review"}{" "}
                · {row.snapshot.slice(0, 8)} → {branch}
              </span>
            </header>
            {!archived && !stage?.number && data.checksEnabled!==false && (
              <div className="jump14">
                <button
                  className="citation"
                  onClick={() =>
                    document
                      .querySelector(".checks-panel")
                      ?.scrollIntoView({ block: "center" })
                  }
                >
                  {report && matched ? "View result ↓" : "Go to checks ↓"}
                </button>
                {!row.parentId && (
                  <span>Review the edits before continuing.</span>
                )}
              </div>
            )}
            {row.parentId ? (
              <div className="repair-note">
                <strong>
                  {row.repairMethod === "local"
                    ? "Local lint fix"
                    : "Gemini repair"}{" "}
                  ·{" "}
                  {stage?.number
                    ? "Published"
                    : report
                      ? "Check results below"
                      : "Review before running"}
                </strong>

                <button
                  disabled={busy}
                  className="citation"
                  onClick={() => {
                    setApproved(false);
                    setChoice(undefined);
                    setSelected(row.parentId);
                    setError("");
                  }}
                >
                  Open previous proposal
                </button>
              </div>
            ) : null}
            {stage?.sha && row.edits && <p>Published files are locked.</p>}
            {items.map(({ fileId, edit }) => {
              const checked = ids.includes(fileId);
              return (
                <section className="file-edit" key={fileId}>
                  <header>
                    <label>
                      {row.edits && (
                        <input
                          type="checkbox"
                          aria-label={"Include " + edit.path}
                          checked={checked}
                          disabled={
                            busy || validating || !!stage?.sha || archived
                          }
                          onChange={() => {
                            setApproved(false);
                            setError("");
                            setChoice({
                              id: row.id,
                              ids: checked
                                ? ids.filter((id) => id !== fileId)
                                : [...ids, fileId],
                            });
                          }}
                        />
                      )}
                      {edit.path}
                    </label>
                    <small>
                      {!checked ? "Excluded · " : ""}L{edit.first}–{edit.last} ·{" "}
                      <span className="connected">
                        +{edit.replacement.split("\n").length}
                      </span>{" "}
                      −{edit.before.split("\n").length}
                    </small>
                  </header>
                  <details open={checked}>
                    <summary>View diff</summary>
                    <div className="edit-diff">
                      <pre className="removed">
                        {edit.before
                          .split("\n")
                          .map((l) => "- " + l)
                          .join("\n")}
                      </pre>
                      <pre className="added">
                        {edit.replacement
                          .split("\n")
                          .map((l) => "+ " + l)
                          .join("\n")}
                      </pre>
                    </div>
                  </details>
                  {edit.repairs?.map((fix, i) => (
                    <details key={i} open={checked}>
                      <summary>
                        Correction {i + 1} · L{fix.first}–{fix.last} after
                        preceding edits
                      </summary>
                      <div className="edit-diff">
                        <pre className="removed">
                          {fix.before
                            .split("\n")
                            .map((l) => "- " + l)
                            .join("\n")}
                        </pre>
                        <pre className="added">
                          {fix.replacement
                            .split("\n")
                            .map((l) => "+ " + l)
                            .join("\n")}
                        </pre>
                      </div>
                    </details>
                  ))}
                </section>
              );
            })}
            {!archived && (
              <div className="edit-actions">
                <button
                  className="secondary"
                  disabled={busy || !ids.length}
                  onClick={downloadPatch}
                >
                  Download patch
                </button>
                <small>Selected files only · No GitHub write</small>
              </div>
            )}
            {!ids.length && (
              <p role="status">Select at least one file to continue.</p>
            )}

            {archived && (
              <p>
                Archived snapshot. Existing PRs remain available. Prepare new
                edits on the latest revision.
              </p>
            )}
            {stage?.checkedAt && (
              <p>
                GitHub status checked{" "}
                {new Date(stage.checkedAt).toLocaleString()}
              </p>
            )}
            <div className="edit-actions">
              {stage && refLink(stage, "Change")}
              {row.undo && refLink(row.undo, "Revert")}
              {stage?.number ? (
                <button
                  className="secondary"
                  disabled={busy || !data.login}
                  onClick={() => run("refresh")}
                >
                  Refresh PR status
                </button>
              ) : null}
            </div>
            {error && <p role="alert">{error}</p>}
            {data.checksEnabled===false && !stage?.number && !archived && <p role="status">Project checks and draft publishing are available in the local Docker edition. Download the patch above to test the changes.</p>}
            {data.checksEnabled!==false && (!stage?.number || report) && (
              <Checks
                key={
                  row.id +
                  ":" +
                  ids.join(",") +
                  ":" +
                  report?.id +
                  ":" +
                  canShare
                }
                request={request}
                previewPath={base + "/" + row.id + "/repair"}
                selectionKey={row.edits ? JSON.stringify(ids) : ""}
                report={report}
                history={row.checkHistory}
                matched={matched}
                ready={!archived && !!ids.length}
                repair={repair}
                connected={!!data.login}
                canShare={canShare}
                online={validating || !!(helper ?? data.helperOnline)}
                locked={!!stage?.sha}
                disabled={busy || !data.login}
                run={validate}
                completed={!!stage?.number || archived}
              />
            )}
            {stage?.number && <ActionRuns data={stage.workflows} repo={repo} />}
            {(stage?.status === "branch" || row.undo?.status === "branch") && (
              <p>
                Branch published. Retry this proposal to finish the pull
                request.
              </p>
            )}
            {existing && operation==="publish" && !archived && <div className="confirm14" role="status">
              <strong>These changes are already in PR #{existing}.</strong>
              <p>No duplicate was created.</p>
              <div className="edit-actions"><a className="primary" href={link+"/pull/"+existing} target="_blank" rel="noreferrer">View existing PR</a>
              <button className="citation" onClick={()=>setDuplicate(undefined)}>I closed it on GitHub</button></div>
            </div>}
            {!existing && operation && (operation!=="publish" || data.checksEnabled!==false) &&
              (!archived || !!stage?.number) &&
              !row.undo?.number &&
              verified &&
              (operation !== "publish" || checkedForPublication) &&
              (!approved ? (
                <button
                  className={operation === "publish" ? "primary" : "secondary"}
                  disabled={busy || !data.login}
                  onClick={() => setApproved(true)}
                >
                  {operation === "publish"
                    ? "Prepare draft PR"
                    : operation === "close"
                      ? "Review closure"
                      : "Review revert"}
                </button>
              ) : (
                <div className="confirm14">
                  <p>
                    {operation === "close"
                      ? "Close this open PR without merging. The branch remains on GitHub."
                      : "Publish " +
                        (operation === "revert"
                          ? "a revert"
                          : included.length +
                            " selected file" +
                            (included.length === 1 ? "" : "s")) +
                        " on a public branch and open a draft PR in " +
                        repo +
                        "? This may trigger CI. Nothing merges automatically."}
                  </p>
                  <div className="edit-actions">
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => setApproved(false)}
                    >
                      Cancel
                    </button>
                    <button
                      className="primary"
                      disabled={busy || !data.login || !approved}
                      onClick={() => run(operation)}
                    >
                      <GitPullRequest size={16} />
                      {operation === "close"
                        ? "Close pull request"
                        : operation === "revert"
                          ? "Create revert PR"
                          : "Create draft PR"}
                    </button>
                  </div>
                </div>
              ))}
          </article>
        )}
      </div>
    </section>
  );
}
