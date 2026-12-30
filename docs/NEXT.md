# Next development session

Goal: turn the working 0.1.0 local vertical slice into a verified production candidate. Do not claim that the current checkpoint is market-ready.

1. Run locally and understand the flow. Use `npm ci`, `npm run dev`, select sample repo, inspect `apps/api/src/app.js`, `packages/core/src/jobs.js`, `packages/core/src/ai.js` and the React workspace.
2. Create your own GitHub repository (with your permission). Never publish `.env`, test/local accounts, or `.data` files.
3. Install Docker Desktop and run the local Compose integration stack. Test separate worker and queue failure/restart; add integration tests for Mongo uniqueness, atomic per-user quota, Redis rate limiter and Qdrant scope/delete.
4. Choose a real LLM/embeddings provider and configure your key privately. Prove a fresh repository is actually indexed, and inspect real model results and valid citations. Budget caps and provider cost control must be tested before deployment.
5. Implement remaining production gates: account recovery/deletion, email verification, bounded retries/backoff, job idempotency, atomic quota and concurrency safeguards, deletion consistency, structured observability/metrics, accessibility and security review.
6. Deploy with actual hosting configuration, TLS and authenticated services. Verify health/readiness, backup/restore, consent text, privacy and deletion semantics. Measure latency and quality.
7. Add screenshots/demo recording, architecture, genuine metrics and final README to GitHub. Add resume bullets only for features you can demonstrate and explain.

Suggested commit: `feat: build authenticated repository intelligence vertical slice`.
