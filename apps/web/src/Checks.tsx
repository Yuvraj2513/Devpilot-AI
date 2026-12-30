import {
  CheckCircle2,
  CircleDashed,
  Download,
  ShieldCheck,
  LoaderCircle,
  AlertTriangle,
} from "lucide-react";
import { useState, useEffect } from "react";

export type CheckReport = {
  id: string;
  status: "queued" | "running" | "failed" | "passed" | "interrupted";
  started: number;
  finished?: number;
  expires?: number;
  paths: string[];
  snapshot: string;
  baseline?: CheckReport["checks"];
  phase?: string;
  step?: string;
  checks: {
    comparison?: string;
    name: string;
    state: "passed" | "failed" | "skipped";
    detail: string;
    duration: number;
  }[];
};
export type Workflows = {
  head: string;
  available: boolean;
  runs: { id: number; name: string; state: string }[];
};
const phases = [
  ["setup", "Snapshot & npm ci"],
  ["lint", "Lint"],
  ["types", "TypeScript"],
  ["test", "Project tests"],
  ["build", "Production build"],
];
export function ActionRuns({ data, repo }: { data?: Workflows; repo: string }) {
  return (
    <div className="action-runs">
      <strong>
        GitHub Actions {data?.head && " · " + data.head.slice(0, 8)}
      </strong>
      <p>
        {!data
          ? "Refresh PR status to check workflows."
          : !data.available
            ? "Workflow status unavailable. Check Actions access on GitHub."
            : !data.runs.length
              ? "No workflow runs reported for this PR head."
              : "Recent runs on GitHub for this commit"}
      </p>
      {data?.runs.map((r) => (
        <a
          target="_blank"
          rel="noreferrer"
          key={r.id}
          href={"https://github.com/" + repo + "/actions/runs/" + r.id}
        >
          {r.name} · {r.state} ↗
        </a>
      ))}
    </div>
  );
}
type Preview = {
  previewId: string;
  corrections: {
    path: string;
    first: number;
    last: number;
    before: string;
    replacement: string;
  }[];
};
export function Checks({
  request,
  previewPath,
  selectionKey,
  report,
  history,
  matched,
  ready,
  disabled,
  run,
  completed,
  online,
  canShare,
  repair,
  connected,
  locked,
}: {
  request: <T>(url: string, options?: RequestInit) => Promise<T>;
  previewPath: string;
  selectionKey: string;
  report?: CheckReport;
  history?: CheckReport[];
  matched: boolean;
  ready: boolean;
  disabled: boolean;
  run: () => void;
  completed: boolean;
  online: boolean;
  canShare: boolean;
  repair: (method: "local" | "gemini", previewId?: string) => void;
  connected: boolean;
  locked: boolean;
}) {
  const [share, setShare] = useState(false);

  const active = report?.status === "queued" || report?.status === "running";
  const stale = !!report && !matched;
  const expired =
    report?.status === "passed" &&
    !!report.expires &&
    report.expires <= Date.now();
  const legacy =
    !!report &&
    (!report.baseline ||
      (report.status === "passed" &&
        (report.baseline.length !== 5 ||
          report.checks.length !== 5 ||
          !report.expires)));
  const lint = report?.checks.find(
    (c) => c.name === "lint" && c.state === "failed",
  );
  const setup = [...(report?.baseline || []), ...(report?.checks || [])].find(
    (c) => c.name === "setup" && c.state === "failed",
  );
  const failures = report?.checks.filter((c) => c.state === "failed") || [];
  const same =
    report?.status === "failed" &&
    lint?.comparison === "Same lint output" &&
    failures.length === 1 &&
    report?.checks.length === 5 &&
    !report.checks.some((c) => c.comparison === "Missing check");
  const count = lint?.detail.match(/\bno-unused-vars\s*$/gm)?.length || 0;
  const local = !!(
    count &&
    matched &&
    !locked &&
    !completed &&
    report?.status === "failed"
  );
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState("");

  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!local) return;
    let live = true;
    setProblem("");
    setPreview(undefined);

    request<Preview>(previewPath, {
      method: "POST",
      body: JSON.stringify({
        method: "local",
        previewOnly: true,
        reportId: report?.id,
        ...(selectionKey ? { selection: JSON.parse(selectionKey) } : {}),
      }),
    })
      .then((v) => {
        if (live) setPreview(v);
      })
      .catch((e) => {
        if (live) setProblem(e.message);
      });
    return () => {
      live = false;
    };
  }, [local, report?.id, previewPath, selectionKey, request, retry]);
  const state = stale
    ? "Selection changed"
    : legacy
      ? "Previous version"
      : expired
        ? "Expired"
        : report?.status || "Not run";
  const label = report?.checks.filter((x) => x.state === "passed").length || 0;
  const skipped =
    report?.checks.filter((x) => x.state === "skipped").length || 0;
  function download() {
    const href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = href;
    link.download = "checks-" + report?.snapshot.slice(0, 8) + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 3000);
  }
  const passed = state === "passed";
  const retryNeeded =
    stale || expired || legacy || report?.status === "interrupted";
  const network =
    setup && /codeload|fetch failed|UND_ERR|GitHub archive/.test(setup.detail);
  const headline = active
    ? report?.phase === "proposal"
      ? "Checking proposal…"
      : "Checking original…"
    : stale
      ? "File selection changed"
      : expired
        ? "Checks expired"
        : legacy
          ? "Refresh this report"
          : passed
            ? skipped
              ? "Available checks passed"
              : "Checks passed"
            : report?.status === "interrupted"
              ? "Check interrupted"
              : setup
                ? network
                  ? "Couldn’t download the code"
                  : "Couldn’t set up this project"
                : same
                  ? count
                    ? count +
                      " unused " +
                      (count === 1 ? "name" : "names") +
                      " in both versions"
                    : "Both versions have the same lint errors"
                  : report?.status === "failed"
                    ? failures.some((c) => c.comparison === "New failure")
                      ? "A new issue needs review"
                      : "Checks need attention"
                    : "Check your changes";
  const skippedNames = phases
    .filter(([key]) =>
      report?.checks.some((c) => c.name === key && c.state === "skipped"),
    )
    .map(([, title]) => title)
    .join(", ");
  const explanation = active
    ? "Keep Docker running. This updates automatically."
    : retryNeeded
      ? completed
        ? "Saved report for this revision."
        : "Run a fresh check before publishing."
      : passed
        ? skipped
          ? "Not run — " +
            skippedNames +
            ". Review the behavior before merging."
          : "Review the behavior before merging."
        : network
          ? "Your changes are saved. Check your connection to codeload.github.com and try again."
          : setup
            ? /package-lock|build script|workspace/.test(setup.detail)
              ? "Use an npm project with a root package-lock.json and a build script."
              : "See the setup log in Technical details before retrying."
            : same
              ? "These issues were already present in the original code. The proposal needs a fix before publishing."
              : report?.status === "failed"
                ? failures.length
                  ? phases
                      .filter(([k]) => failures.some((c) => c.name === k))
                      .map(([, n]) => n)
                      .join(", ") +
                    " failed. See Technical details before publishing."
                  : "Checks were incomplete. See Technical details and retry."
                : "DevPilot will verify the selected files against GitHub. Nothing will be published.";
  const manual = !completed && !active && ready;
  const runButton = (
    <div className="run14">
      <p>
        Only continue if you trust this project. This runs npm scripts in Docker
        on the original and edited code.
      </p>
      <button
        className="primary"
        disabled={disabled || !connected}
        onClick={run}
      >
        {!report || stale
          ? "Check changes"
          : passed || local
            ? "Run checks again"
            : "Retry checks"}
      </button>
    </div>
  );
  return (
    <section aria-label="Project checks" className="checks-panel simple14">
      <div role="status" aria-live="polite">
        <strong className="check-status" data-state={state}>
          {active ? (
            <LoaderCircle size={19} className="spin" />
          ) : passed ? (
            <CheckCircle2 size={19} />
          ) : report ? (
            <AlertTriangle size={19} />
          ) : (
            <ShieldCheck size={19} />
          )}
          {headline}
        </strong>
        <p>{explanation}</p>
      </div>
      {manual && !connected && (
        <p className="hint14">Connect GitHub above to continue.</p>
      )}
      {manual && connected && !online && !passed && (
        <p className="hint14">
          If Docker checks are offline, open Start-DevPilot.cmd first.
        </p>
      )}
      {local &&
        ready &&
        (problem ? (
          <>
            <p role="alert">{problem}</p>
            <button className="citation" onClick={() => setRetry((n) => n + 1)}>
              Retry preview
            </button>
          </>
        ) : !preview ? (
          <p role="status">Looking for a local fix…</p>
        ) : (
          <details className="fix14">
            <summary>Review fix</summary>
            <p>
              DevPilot will save a new proposal. The original stays in history.
            </p>
            {preview.corrections.map((fix, i) => (
              <div key={i}>
                <strong>
                  {fix.path} · L{fix.first}–{fix.last}
                </strong>
                <div className="edit-diff">
                  <pre className="removed">
                    {fix.before
                      .split("\n")
                      .map((s) => "- " + s)
                      .join("\n")}
                  </pre>
                  <pre className="added">
                    {fix.replacement
                      .split("\n")
                      .map((s) => "+ " + s)
                      .join("\n")}
                  </pre>
                </div>
              </div>
            ))}
            <p>
              Only apply if you trust the project. This runs npm scripts in
              Docker on both versions. Nothing is published.
            </p>
            <div className="edit-actions">
              <button
                className="primary"
                disabled={disabled || !connected}
                onClick={() => repair("local", preview.previewId)}
              >
                Apply fix &amp; re-run
              </button>
              <button
                className="citation"
                disabled={disabled || !connected}
                onClick={() => repair("local")}
              >
                Save without running
              </button>
            </div>
          </details>
        ))}
      {manual && connected && !passed && (!local || !!problem) && runButton}
      {report && (
        <details className="technical14">
          <summary>Technical details</summary>
          <p>
            {report.snapshot.slice(0, 8)} · {report.paths.join(", ")} ·{" "}
            {new Date(report.started).toLocaleString()}
          </p>
          {active && report.step && (
            <p>Running {phases.find(([k]) => k === report.step)?.[1]}</p>
          )}
          <div className="compare-grid">
            <div className="compare-head">
              <strong>Check</strong>
              <strong>Original</strong>
              <strong>Proposal</strong>
              <strong>Comparison</strong>
            </div>
            {phases.map(([key, name]) => {
              const left = report?.baseline?.find((c) => c.name === key),
                right = report?.checks.find((c) => c.name === key);
              return (
                <div key={key}>
                  <strong>{name}</strong>
                  {[left, right].map((c, i) => {
                    const running =
                      active &&
                      report?.phase === (i ? "proposal" : "baseline") &&
                      report.step === key;
                    return (
                      <span key={i} data-state={c?.state}>
                        {running ? (
                          <LoaderCircle className="spin" size={14} />
                        ) : c?.state === "passed" ? (
                          <CheckCircle2 size={14} />
                        ) : c?.state === "failed" ? (
                          <AlertTriangle size={14} />
                        ) : (
                          <CircleDashed size={14} />
                        )}
                        {running
                          ? "Running"
                          : c?.state || (active ? "Pending" : "Not run")}
                        {c && c.state !== "skipped" && (
                          <small>{(c.duration / 1000).toFixed(1)}s</small>
                        )}
                      </span>
                    );
                  })}
                  <small>{right?.comparison || "—"}</small>
                </div>
              );
            })}
          </div>
          {[report?.baseline, report?.checks].map((items, i) =>
            items
              ?.filter((c) => c.state === "failed")
              .map((x) => (
                <details
                  key={i + x.name}
                  open={(!same && i === 1) || x.name === "setup"}
                >
                  <summary>
                    {i ? "Proposal" : "Original"} · {x.name} failed
                  </summary>
                  <pre>{x.detail}</pre>
                </details>
              )),
          )}
          {report?.finished && (
            <div className="edit-actions">
              <small>
                {label} passed ·{" "}
                {failures.length + (setup && !report.checks.length ? 1 : 0)}{" "}
                failed · {skipped} skipped ·{" "}
                {((report.finished - report.started) / 1000).toFixed(1)}s
              </small>
              <button className="citation" onClick={download}>
                <Download size={14} /> Export report
              </button>
            </div>
          )}
          {!!skipped && (
            <p>
              Skipped checks had no matching script or configuration. Their
              behavior is untested.
            </p>
          )}
          {report?.status === "passed" &&
            !legacy &&
            report.expires &&
            !stale &&
            !expired && (
              <p>
                Checks valid until {new Date(report.expires).toLocaleString()}.
                Review the UI and behavior before merging.
              </p>
            )}
          {history && history.length > 0 && (
            <details>
              <summary>Earlier checks · {history.length}</summary>
              {history.map((x) => (
                <p key={x.id}>
                  {new Date(x.started).toLocaleString()} · {x.status} ·{" "}
                  {x.paths.join(", ")}
                </p>
              ))}
            </details>
          )}

          {manual && connected && (passed || (local && !problem)) && runButton}
        </details>
      )}
      {matched &&
        !locked &&
        !completed &&
        report?.status === "failed" &&
        report.checks.some(
          (c) => c.name !== "setup" && c.state === "failed",
        ) && (
          <details className="ai13">
            <summary>Optional Gemini repair</summary>
            <p>
              Prepare a separate AI suggestion for issues the local fix cannot
              handle.
            </p>
            {canShare ? (
              <>
                <label>
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={share}
                    onChange={(e) => setShare(e.target.checked)}
                  />{" "}
                  Share the complete selected proposal files and failure details
                  with Gemini for one repair request. Review for sensitive data
                  first.
                </label>
                <button
                  className="secondary"
                  disabled={disabled || !share}
                  onClick={() => {
                    setShare(false);
                    repair("gemini");
                  }}
                >
                  Suggest fix with Gemini
                </button>
              </>
            ) : (
              <p>Enable Gemini for this snapshot to request an AI fix.</p>
            )}
          </details>
        )}
    </section>
  );
}
