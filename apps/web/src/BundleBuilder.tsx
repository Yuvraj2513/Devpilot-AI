import { useEffect, useState } from "react";
import {
  Files,
  Search,
  Sparkles,
  LoaderCircle,
  ArrowRight,
} from "lucide-react";

type Source = { id: string; path: string; size?: number; lineCount: number };
type Props = {
  files: Source[];
  snapshot: string;
  enabled: boolean;
  busy: boolean;
  post: (data: unknown) => Promise<{ id: string }>;
  onBusy: (value: boolean) => void;
  onCreated: (id: string) => void;
  usage: { remaining: number; limit: number; resetsAt: number | null } | null;
};
export function BundleBuilder({
  files,
  snapshot,
  enabled,
  busy,
  post,
  onBusy,
  onCreated,
  usage,
}: Props) {
  const [ids, setIds] = useState<string[]>([]);
  const [task, setTask] = useState("");
  const [filter, setFilter] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) setConsent(false);
  }, [enabled]);
  const choices = files.filter(
    (f) =>
      /\.(?:[jt]sx?|mjs|cjs|css)$/i.test(f.path) && !f.path.endsWith(".d.ts"),
  );
  const selected = choices.filter((f) => ids.includes(f.id));
  const bytes = selected.reduce((a, f) => a + (f.size || 0), 0);
  const visible = choices.filter(
    (f) =>
      f.path.toLowerCase().includes(filter.trim().toLowerCase()) ||
      ids.includes(f.id),
  );
  const reason = !enabled
    ? "Enable Gemini to prepare a proposal."
    : usage?.remaining === 0
      ? "Proposal limit reached."
      : ids.length < 2
        ? "Choose at least two files."
        : bytes > 64000
          ? "Reduce the selection to 64,000 bytes or less."
          : task.trim().length < 8
            ? "Describe the change in at least 8 characters."
            : !consent
              ? "Confirm file sharing for this request."
              : "";
  async function prepare() {
    if (reason || busy) return;
    setError("");
    onBusy(true);
    setConsent(false);
    try {
      const result = await post({
        fileIds: ids,
        snapshot,
        instruction: task.trim(),
        geminiConsent: true,
        shareFiles: true,
      });
      setTask("");
      setIds([]);
      setFilter("");
      onCreated(result.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      onBusy(false);
    }
  }
  return (
    <section className="studio" aria-label="Multi-file changes">
      <header>
        <div>
          <div className="eyebrow">
            <Files size={16} /> CHANGE SET
          </div>
          <h2>Plan a multi-file change</h2>
          <p>
            Choose 2–4 existing files. Review each diff before exporting a patch
            or opening a draft PR.
          </p>
        </div>
        <div className="studio-count">
          <span>Snapshot · {snapshot.slice(0, 8)}</span>
          {usage && (
            <>
              <strong>
                {usage.remaining} / {usage.limit} proposals left
              </strong>
              <small>
                {usage.resetsAt
                  ? "Resets " + new Date(usage.resetsAt).toLocaleString()
                  : "24 hours from first request"}
              </small>
            </>
          )}
        </div>
      </header>
      <div className="studio-grid">
        <section className="change-box">
          <header>
            <strong>1 · Choose files</strong>
            <span>{ids.length} / 4 selected</span>
          </header>
          <div className="search">
            <Search size={16} />
            <input
              type="search"
              aria-label="Filter change files"
              placeholder="Find a JS, TS or CSS file"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="studio-files">
            {visible.map((f) => {
              const checked = ids.includes(f.id);
              return (
                <label key={f.id} data-checked={checked}>
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={"Select " + f.path}
                    disabled={busy || (!checked && ids.length >= 4)}
                    onChange={() => {
                      setIds(
                        checked
                          ? ids.filter((x) => x !== f.id)
                          : [...ids, f.id],
                      );
                      setConsent(false);
                      setError("");
                    }}
                  />
                  <span>{f.path}</span>
                  <small>{f.lineCount} lines</small>
                </label>
              );
            })}
            {!visible.length && <p>No matching files.</p>}
          </div>
          <small>
            {bytes.toLocaleString()} / 64,000 bytes · JS, JSX, TS, TSX and CSS
          </small>
        </section>
        <section className="change-box">
          <header>
            <strong>2 · Describe the change</strong>
            <span>{task.length} / 1500</span>
          </header>
          <textarea
            aria-label="Change instruction"
            value={task}
            disabled={busy}
            maxLength={1500}
            onChange={(e) => {
              setTask(e.target.value);
              setConsent(false);
              setError("");
            }}
            placeholder="Example: Add a compact view toggle in App.jsx and reduce table spacing in App.css when compact mode is on."
          />
          <p>
            Request one focused edit per file. The proposal is saved in Pull
            requests. GitHub stays unchanged until you approve publication.
          </p>
          <label className="studio-consent">
            <input
              type="checkbox"
              checked={consent}
              disabled={busy || !enabled || ids.length < 2}
              onChange={(e) => setConsent(e.target.checked)}
            />
            Share the instruction and full contents of these selected files with
            Gemini once.
          </label>
          <small>
            Only share authorized, non-sensitive code. Google may use free-tier
            input for product improvement.
          </small>
          {error && <p role="alert">{error}</p>}
          <div className="edit-actions">
            <button
              className="primary"
              disabled={!!reason || busy}
              onClick={prepare}
            >
              {busy ? (
                <>
                  <LoaderCircle size={16} className="spin" />
                  Preparing…
                </>
              ) : (
                <>
                  <Sparkles size={16} />
                  Prepare change set
                  <ArrowRight size={15} />
                </>
              )}
            </button>
            <small>1 Gemini request</small>
          </div>
          <small role="status">
            {busy ? "Checking all proposed files…" : reason}
          </small>
        </section>
      </div>
      <p>
        For one file, use Prepare change on a cited answer or review finding.
        The local companion supports single-file changes.
      </p>
    </section>
  );
}
