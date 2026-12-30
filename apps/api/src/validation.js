import { compareStep } from "./comparison.js";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ApiError, digest, possibleSecret } from "@devpilot/core";

const steps = ["setup", "lint", "types", "test", "build"];
const result = z
  .object({
    name: z.enum(steps),
    state: z.enum(["passed", "skipped", "failed"]),
    duration: z.number().int().min(0).max(1200000),
    detail: z.string().max(1800),
  })
  .strict();
const fail = (status, message) => {
  throw new ApiError(status, "VALIDATION", message);
};
const clean = (text) =>
  possibleSecret(text)
    ? "Output hidden because it may contain credentials."
    : text.replace(/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, "");
export function keyFor(row, files) {
  return digest(
    JSON.stringify([
      row.id,
      row.snapshot,
      files.map(({ file, content }) => [
        file.id,
        file.path,
        digest(file.content),
        digest(content),
      ]),
    ]),
  );
}
export function requireReport(row, files) {
  const v = row.validation;
  if (
    v?.baseline?.length !== 5 ||
    v?.checks?.length !== 5 ||
    v.status !== "passed" ||
    v.key !== keyFor(row, files) ||
    !(v.expires > Date.now())
  )
    fail(
      409,
      "Run project checks for this exact file selection before publishing.",
    );
}
export function validationQueue(api, store, secret) {
  let heartbeat = 0,
    slot = null;
  function expire() {
    if (
      slot &&
      (slot.deadline <= Date.now() ||
        (slot.phase === "running" && Date.now() - slot.pulse > 60000))
    )
      slot = null;
  }
  function authenticate(req, res, next) {
    const key = Buffer.from(req.get("authorization") || "");
    const expected = Buffer.from("Bearer " + secret);
    if (
      !secret ||
      key.length !== expected.length ||
      !timingSafeEqual(key, expected)
    )
      fail(403, "Runner authentication required.");
    next();
  }
  function publicRow(row) {
    expire();
    if (
      ["queued", "running"].includes(row.validation?.status) &&
      slot?.id !== row.validation.id
    )
      return {
        ...row,
        validation: { ...row.validation, status: "interrupted" },
      };
    return row;
  }
  async function save(job, report) {
    const row = await store.update(
      "proposals",
      { ...job.where, validationId: job.id },
      { validation: report },
    );
    if (!row) fail(409, "Request no longer current.");
    return row;
  }
  api.post("/runner/claim", authenticate, async (req, res) => {
    expire();
    if (req.body?.protocol !== 2)
      fail(409, "Please restart the new validation helper.");
    heartbeat = Date.now();
    const job = slot;
    if (!job || job.phase !== "queued") return res.json({ job: null });
    job.phase = "running";
    job.pulse = Date.now();
    job.deadline = Date.now() + 32 * 60000;
    job.report = { ...job.report, status: "running" };
    await save(job, job.report);
    res.json({ job: { id: job.id, ...job.payload } });
  });
  api.post("/runner/pulse", authenticate, (req, res) => {
    expire();
    if (!slot || slot.phase !== "running" || req.body?.id !== slot.id)
      fail(409, "Inactive check.");
    heartbeat = slot.pulse = Date.now();
    res.json({ ok: true });
  });
  const list = z.array(result).max(5);
  const safe = (items) => items.map((c) => ({ ...c, detail: clean(c.detail) }));
  function ordered(items) {
    if (items.some((c, i) => c.name !== steps[i]))
      fail(422, "Unexpected report order.");
  }
  function complete(items) {
    ordered(items);
    if (
      !items.length ||
      items[0].state === "skipped" ||
      (items[0].state === "failed" && items.length !== 1) ||
      (items.length === 5
        ? items[4].state === "skipped"
        : items.at(-1).state !== "failed")
    )
      fail(422, "Include complete checks or a terminal failure.");
  }
  api.post("/runner/progress", authenticate, async (req, res) => {
    expire();
    const job = slot;
    const { id, phase, step, baseline, checks } = z
      .object({
        id: z.string().uuid(),
        phase: z.enum(["baseline", "proposal"]),
        step: z.enum(steps),
        baseline: list,
        checks: list,
      })
      .strict()
      .parse(req.body);
    if (!job || id !== job.id || job.phase !== "running")
      fail(409, "Check is no longer active.");
    ordered(baseline);
    ordered(checks);
    if (phase === "proposal") complete(baseline);
    if (
      steps.indexOf(step) !==
        (phase === "baseline" ? baseline : checks).length ||
      (phase === "baseline" && checks.length)
    )
      fail(422, "Invalid progress.");
    heartbeat = job.pulse = Date.now();
    job.report = {
      ...job.report,
      phase,
      step,
      baseline: safe(baseline),
      checks: safe(checks),
    };
    await save(job, job.report);
    res.json({ ok: true });
  });
  api.post("/runner/result", authenticate, async (req, res) => {
    expire();
    const job = slot;
    const { id, checks, baseline } = z
      .object({ id: z.string().uuid(), checks: list, baseline: list })
      .strict()
      .parse(req.body);
    if (!job || id !== job.id || job.phase !== "running")
      fail(409, "Runner job expired or already finished.");
    complete(baseline);
    if (baseline[0].state === "passed") complete(checks);
    else if (checks.length) fail(422, "Setup failed on the original.");
    const failed =
      baseline.length !== 5 ||
      !checks.length ||
      checks.length !== 5 ||
      checks.some(
        (c, i) =>
          c.state === "failed" ||
          (c.state === "skipped" && baseline[i]?.state !== "skipped"),
      );
    const finished = Date.now();
    job.phase = "saving";
    try {
      await save(job, {
        ...job.report,
        status: failed ? "failed" : "passed",
        phase: "complete",
        step: null,
        baseline: safe(baseline),
        finished,
        expires: finished + 86400000,
        checks: safe(checks).map((c, i) => ({
          ...c,
          comparison: compareStep(safe(baseline)[i], c),
        })),
      });
      slot = null;
      heartbeat = Date.now();
      res.json({ ok: true });
    } catch (e) {
      job.phase = "running";
      job.pulse = Date.now();
      throw e;
    }
  });
  return {
    publicRow,
    online() {
      expire();
      return !!secret && (Date.now() - heartbeat < 15000 || !!slot);
    },
    busy(repoId) {
      expire();
      return slot?.where.repoId === repoId;
    },
    async queue(where, row, repo, files) {
      expire();
      if (slot)
        fail(
          409,
          "One project is already being checked. Wait for it to finish.",
        );
      if (!secret || Date.now() - heartbeat > 15000)
        fail(
          409,
          "Launch Start-DevPilot.cmd in your DevPilot folder. Wait for the helper to be ready, then try again.",
        );
      const id = randomUUID(),
        started = Date.now();
      const report = {
        id,
        status: "queued",
        baseline: [],
        started,
        key: keyFor(row, files),
        snapshot: row.snapshot,
        paths: files.map((x) => x.file.path),
        checks: [],
      };
      const job = {
        phase: "saving",
        id,
        where,
        report,
        deadline: started + 45000,
        payload: {
          repo,
          snapshot: row.snapshot,
          files: files.map(({ file, content }) => ({
            path: file.path,
            before: digest(file.content),
            content,
          })),
        },
      };
      slot = job;
      const previous = publicRow(row).validation;
      const history = [previous, ...(row.checkHistory || [])]
        .filter(Boolean)
        .slice(0, 3);
      try {
        const saved = await store.update("proposals", where, {
          validationId: id,
          validation: report,
          checkHistory: history,
        });
        if (!saved) fail(409, "Proposal no longer available.");
        job.phase = "queued";
        return saved;
      } catch (e) {
        slot = null;
        throw e;
      }
    },
  };
}
export async function workflowSummary(gh, head) {
  try {
    if (!/^[a-f0-9]{40}$/.test(head)) throw Error();
    const data = await gh("/actions/runs?head_sha=" + head + "&per_page=30");
    const runs = data.workflow_runs
      .filter((r) => r.head_sha === head && Number.isSafeInteger(r.id))
      .slice(0, 10)
      .map((r) => ({
        id: r.id,
        name: String(r.name || "Workflow").slice(0, 100),
        state: String(r.conclusion || r.status || "unknown").slice(0, 40),
      }));
    return { head, runs, available: true };
  } catch {
    return { head, runs: [], available: false };
  }
}
