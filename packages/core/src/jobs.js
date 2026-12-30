import { buildSemantic, removeSemantic } from "./semantic.js";
import { possibleSecret } from "./security.js";
import { importSource } from "./github.js";
import { chunkFile, indexVectors, deleteVectors, reviewFile } from "./ai.js";
export async function runJob(store, cfg, id) {
  const job = await store.get("jobs", { id });
  if (!job || job.status === "completed") return;
  const repo = await store.get("repositories", {
    id: job.repoId,
    ownerId: job.ownerId,
  });
  if (!repo) return;
  const progress = async (value) => {
    await store.update("jobs", { id }, { status: "running", progress: value });
    if (job.type === "sync")
      await store.update(
        "repositories",
        { id: repo.id, status: "syncing", commitSha: job.commitSha },
        { progress: value },
      );
    if (job.type === "semantic")
      await store.update(
        "repositories",
        { id: repo.id },
        { semanticProgress: value },
      );
    if (job.type === "index")
      await store.update(
        "repositories",
        { id: repo.id },
        { status: "indexing", progress: value },
      );
  };
  try {
    await progress(5);
    if (job.type === "sync") {
      const where = {
        id: repo.id,
        ownerId: repo.ownerId,
        status: "syncing",
        commitSha: job.commitSha,
      };
      if (repo.commitSha !== job.commitSha || repo.status !== "syncing")
        throw Error("Stale sync");
      const incoming = await importSource(repo, cfg, progress);
      const scope = {
        repoId: repo.id,
        ownerId: repo.ownerId,
        commitSha: incoming.commitSha,
      };
      const patch = {
        branch: incoming.branch,
        status: "ready",
        progress: 100,
        syncError: null,
        lastSyncAt: new Date().toISOString(),
      };
      if (incoming.commitSha !== repo.commitSha) {
        // Publish the new snapshot by switching the pointer only after all blobs are stored.
        // Keep older file IDs stable so PR history and rollback survive a sync.
        const existing = await store.list("files", scope);
        for (const f of incoming.files) {
          if (existing.some((x) => x.path === f.path)) continue;
          await store.insert("files", {
            ...f,
            ...scope,
            lineCount: f.content.split("\n").length,
          });
        }
        if (repo.semantic) await removeSemantic(cfg, repo);
        Object.assign(patch, {
          commitSha: incoming.commitSha,
          originalCommit: repo.originalCommit || repo.commitSha,
          fileCount: (await store.list("files", scope)).length,
          semantic: null,
          semanticProgress: 0,
          semanticCount: 0,
          semanticError: null,
        });
      }
      if (!(await store.update("repositories", where, patch)))
        throw Error("Snapshot changed");
    } else if (job.type === "semantic") {
      if (
        cfg.aiMode !== "gemini" ||
        !job.consent ||
        job.commitSha !== repo.commitSha
      )
        throw Error("Invalid semantic job");
      const files = await store.list("files", {
        repoId: repo.id,
        ownerId: repo.ownerId,
        commitSha: repo.commitSha,
      });
      const chunks = files
        .filter((f) => !possibleSecret(f.content))
        .flatMap(chunkFile);
      const count = await buildSemantic(cfg, repo, chunks, progress);
      await store.update(
        "repositories",
        { id: repo.id },
        {
          status: "ready",
          semantic: "ready",
          semanticProgress: 100,
          semanticCount: count,
        },
      );
    } else if (job.type === "index") {
      const snapshot = await importSource(repo, cfg, progress);
      const current = { ...repo, commitSha: snapshot.commitSha };
      await store.update(
        "repositories",
        { id: repo.id },
        { commitSha: snapshot.commitSha, branch: snapshot.branch },
      );
      await store.remove("files", { repoId: repo.id, ownerId: repo.ownerId });
      const files = [];
      for (const f of snapshot.files)
        files.push(
          await store.insert("files", {
            ...f,
            repoId: repo.id,
            ownerId: repo.ownerId,
            commitSha: snapshot.commitSha,
            lineCount: f.content.split("\n").length,
          }),
        );
      await progress(75);
      if (cfg.aiMode === "openai") {
        await deleteVectors(cfg, current);
        await indexVectors(cfg, current, files.flatMap(chunkFile));
      }
      await store.update(
        "repositories",
        { id: repo.id },
        {
          status: "ready",
          progress: 100,
          fileCount: files.length,
          error: null,
        },
      );
    } else if (job.type === "review") {
      await store.update(
        "reviews",
        { id: job.reviewId },
        { status: "running" },
      );
      const f = await store.get("files", {
        id: job.fileId,
        repoId: repo.id,
        ownerId: repo.ownerId,
      });
      if (!f) throw Error("Source file missing");
      if (cfg.aiMode === "gemini" && !job.geminiConsent)
        throw Error("Missing consent");
      const findings = await reviewFile(cfg, f);
      await progress(75);
      await store.remove("findings", {
        reviewId: job.reviewId,
        ownerId: repo.ownerId,
      });
      for (const finding of findings)
        await store.insert("findings", {
          ...finding,
          reviewId: job.reviewId,
          repoId: repo.id,
          ownerId: repo.ownerId,
          fileId: f.id,
          filePath: f.path,
          status: "open",
        });
      await store.update(
        "reviews",
        { id: job.reviewId },
        { status: "completed", findingCount: findings.length, error: null },
      );
    } else throw Error("Unknown job type");
    await store.update(
      "jobs",
      { id },
      { status: "completed", progress: 100, error: null },
    );
  } catch (e) {
    const message = e.status
      ? e.message
      : "Processing failed. Retry after checking service configuration.";
    await store.update("jobs", { id }, { status: "failed", error: message });
    if (job.type === "sync")
      await store.update(
        "repositories",
        { id: repo.id, status: "syncing", commitSha: job.commitSha },
        { status: "ready", progress: 100, syncError: message },
      );
    if (job.type === "semantic")
      await store.update(
        "repositories",
        { id: repo.id },
        { status: "ready", semantic: "failed", semanticError: message },
      );
    if (job.type === "index")
      await store.update(
        "repositories",
        { id: repo.id },
        { status: "failed", error: message },
      );
    else if (job.reviewId)
      await store.update(
        "reviews",
        { id: job.reviewId },
        { status: "failed", error: message },
      );
    throw e;
  }
}
