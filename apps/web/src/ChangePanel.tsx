import { useState } from "react";
import { GitBranch, ShieldCheck } from "lucide-react";

export type Proposal = {
  proposalId: string;
  path: string;
  first: number;
  last: number;
  before: string;
  replacement: string;
  originalHash: string;
};
type Verified = { id: string; branch: string; commit?: string };
async function local(
  action: string,
  code: string,
  body: unknown,
): Promise<Verified> {
  const result = await fetch("http://127.0.0.1:4818/" + action, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + code,
    },
    body: JSON.stringify(body),
  }).catch(() => {
    throw Error(
      "Cannot reach the companion. Check the terminal and open DevPilot at http://localhost:4000. If a write was interrupted, check git status first.",
    );
  });
  const value = await result.json();
  if (!result.ok) throw Error(value.error || "Check the local repository.");
  return value;
}

export function ChangePanel({
  repo,
  base,
  proposal,
  openPulls,
  discard,
  lock,
}: {
  repo: string;
  base: string;
  proposal: Proposal;
  openPulls: () => void;
  discard: () => void;
  lock: (v: boolean) => void;
}) {
  const [code, setCode] = useState(""),
    [verified, setVerified] = useState<Verified | null>(null),
    [applied, setApplied] = useState(false),
    [approved, setApproved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [commit, setCommit] = useState("");
  async function run(action: "verify" | "apply" | "push") {
    setBusy(true);
    setError("");
    lock(true);
    try {
      const result = await local(
        action,
        code,
        action === "verify"
          ? { ...proposal, repo, base }
          : { id: verified?.id, approved },
      );
      if (action === "verify") {
        setVerified(result);
        lock(false);
      }
      if (action === "apply") setApplied(true);
      if (action === "push") {
        setCommit(result.commit!);
        setCode("");
        lock(false);
      }
    } catch (e) {
      setError((e as Error).message);
      lock(applied);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="change-box">
      <header>
        <div>
          <strong>
            {proposal.path} · lines {proposal.first}–{proposal.last}
          </strong>
          <p>
            {repo} · {base.slice(0, 8)} · Gemini proposal
          </p>
        </div>
        {!applied && (
          <button className="secondary" disabled={busy} onClick={discard}>
            Dismiss preview
          </button>
        )}
      </header>
      <div className="edit-diff" aria-label="Proposed replacement">
        <pre className="removed">
          {proposal.before
            .split("\n")
            .map((x) => "- " + x)
            .join("\n")}
        </pre>
        <pre className="added">
          {proposal.replacement
            .split("\n")
            .map((x) => "+ " + x)
            .join("\n")}
        </pre>
      </div>
      {error && <p role="alert">{error}</p>}
      {!verified ? (
        <>
          <div className="edit-actions">
            <strong>Publish from GitHub without a local clone</strong>
            <button className="primary" onClick={openPulls} disabled={busy}>
              Review for draft PR
            </button>
          </div>
          <p>
            Saved in Pull requests. Dismissing this preview keeps its history.
          </p>
          <h3>Or verify against your local clone</h3>
          <p>
            From the DevPilot folder, run this on your computer with the path to
            your trusted Git clone. Keep the terminal open.
          </p>
          <pre className="local-command">
            node scripts/git-bridge.mjs "C:/path/to/{repo.split("/")[1]}"
          </pre>
          <div className="edit-actions">
            <input
              type="password"
              aria-label="Local pairing code"
              autoComplete="off"
              placeholder="Private pairing code"
              value={code}
              onChange={(e) => setCode(e.target.value.trim())}
            />
            <button
              className="primary"
              disabled={!code || busy}
              onClick={() => void run("verify")}
            >
              <ShieldCheck size={16} /> Verify change
            </button>
          </div>
          <p>
            The code stays in this tab and connects only to your local
            companion. Verification checks the clone, snapshot, file and syntax.
          </p>
        </>
      ) : (
        <>
          <h3>
            <GitBranch size={17} /> {verified.branch}
          </h3>
          {commit ? (
            <>
              <p role="status">
                Pushed {commit.slice(0, 8)} to {repo}. Your default branch is
                unchanged. This workspace still shows the imported snapshot.
              </p>
              <a
                className="secondary"
                href={"https://github.com/" + repo + "/tree/" + verified.branch}
                target="_blank"
                rel="noreferrer"
              >
                View GitHub branch ↗
              </a>{" "}
              <button className="secondary" onClick={discard}>
                Done
              </button>
            </>
          ) : applied ? (
            <>
              <h3>3 · Test the local change</h3>
              <p>
                File updated on the branch above. Run your project checks in the
                clone. Keep this tab open. Pushing publishes the commit to{" "}
                {repo} and may trigger GitHub Actions.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                />{" "}
                I reviewed the diff, tested it locally and approve publishing
                this branch.
              </label>
              <button
                className="primary"
                disabled={!approved || busy}
                onClick={() => void run("push")}
              >
                Commit &amp; push branch
              </button>
            </>
          ) : (
            <>
              <h3>2 · Review and apply</h3>
              <p role="status">
                Repository, commit, clean working tree, source and syntax
                checked. Behavior and types still need testing. Apply switches
                to the new local branch above and updates this one file.
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={() => void run("apply")}
              >
                Apply to local branch
              </button>
            </>
          )}
        </>
      )}
      {busy && <p role="status">Working with your local clone…</p>}
    </section>
  );
}
