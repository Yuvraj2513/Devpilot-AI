# Architecture and interview notes

```mermaid
flowchart LR
  Web[React + TypeScript UI] -->|Same-origin HTTPS; cookies| API[Express API]
  API --> Store[(JSON local / MongoDB)]
  API --> Queue[In-process / Redis BullMQ]
  Queue --> Worker[Job processor]
  Worker --> GitHub[GitHub API: bounded public snapshot]
  Worker --> Store
  Worker --> Static[Deterministic code review]
  Worker --> AI[Optional OpenAI API]
  Worker --> Vector[(Qdrant)]
  API --> Vector
  API --> AI
```

## Why these choices?
- A React frontend handles navigation and evidence inspection. TypeScript keeps API data shapes explicit. Backend uses ESM JavaScript with runtime Zod validation; migrating to strict TypeScript is a future task.
- HTTP-only short-lived access cookies and hashed, rotating refresh tokens avoid putting secrets into localStorage. Every data lookup is owner-scoped on the server. Scrypt is used for password hashing.
- Background import/review isolates slower work. MongoDB is the persistent adapter, Redis/BullMQ the queue and throttle adapter; local JSON plus an in-process queue gives an offline test/demo path. Local JSON is single process, not production storage.
- Import only GitHub public API paths, fetch a commit-specific tree and blobs, cap the inventory and source bytes, filter generated and secret-like files. Imported source is treated as data and never executed.
- Deterministic review produces reproducible warnings. A configured model can add advisory findings, with actual source evidence reconstructed from validated ranges.
- Demo retrieval is lexical, not semantic RAG. Live mode requests embeddings, stores vectors and metadata, and filters Qdrant results by owner/repository/commit. The LLM receives selected excerpts only; returned citation IDs must match the retrieved set. Citation validity is not the same as semantic truth.

## Concurrency and safety before release
The current implementation is a starter vertical slice, not a hardened multi-tenant SaaS. Before publishing: enforce quotas atomically (including concurrent imports), use durable retry/backoff and idempotent transitions, test deletion against active chat/queue races, enforce provider deadlines and cost ceilings, add account deletion and email verification/password recovery, review proxy configuration and IP throttling, use authenticated databases/TLS, test backups/restores, and implement an independent security and dependency review. No billing or repository-write privileges are requested.
