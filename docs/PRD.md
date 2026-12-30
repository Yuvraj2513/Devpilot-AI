# DevPilot AI — Product Requirements Document

**Version:** 1.0 (proposed scope)  
**Date:** 24 December 2026  
**Project owner:** Yuvraj Kumar  
**Product type:** Developer productivity web application  
**Primary objective:** A resume-ready, end-to-end full-stack + AI engineering project for SDE, backend, and full-stack internships and 2027 placements.

## 1. Product vision

DevPilot AI helps developers understand a GitHub repository, identify potentially problematic code, and get contextual explanations and suggestions. It combines authenticated full-stack workflows, asynchronous repository indexing, static checks, semantic retrieval, and LLM-assisted analysis rather than just wrapping a chatbot API.

The product is a learning and portfolio project, not a replacement for human reviewers or a guarantee of bug-free or secure code.

## 2. Problem and target users

- Students and junior developers struggle to understand unfamiliar repositories and identify meaningful improvements.
- Small development teams need a convenient first-pass review with source references that they can verify.
- Generic AI chat frequently lacks relevant repository context and may produce invented answers.

Primary user: a developer or student who wants to import their public repository, review its source, inspect findings, and ask repository-specific questions.

## 3. Product goals and non-goals

### Goals
- Deliver a genuinely functional deployed application with authentication, persistence, APIs, a worker, and an AI workflow.
- Show real code findings with file paths and line ranges and explain their evidence.
- Retrieve repository context for natural-language questions using a vector database and cite relevant source snippets.
- Demonstrate engineering decisions: queueing, rate limiting, isolation, structured output, retries, observability, and tests.
- Make the project easy for recruiters to run and understand with a demo, documentation, architecture diagram, and reproducible tests.

### Non-goals for v1
- Autonomous code modification, push/merge, pull request creation, or remote code execution.
- Private repositories, organization-wide access, GitHub OAuth, and paid subscriptions in the MVP.
- Multi-user teams, real-time collaboration, IDE extensions, and fine-tuning a custom model.
- Claims that AI-generated findings are always correct or that the application performs a comprehensive security audit.

## 4. Scope and priorities

| Priority | Feature | Acceptance condition |
|---|---|---|
| P0 | Account and authentication | Register, log in, log out; authenticated users can access only their own data. |
| P0 | Project dashboard | Add, list, open, and delete imported repositories; show processing and failure states. |
| P0 | GitHub public repository import | Validate a GitHub repo URL; fetch a bounded snapshot at a specific commit through GitHub APIs; persist commit SHA and file inventory. |
| P0 | Asynchronous indexing | Worker filters supported files, chunks text, generates embeddings, stores source metadata, and reports progress and failure. |
| P0 | Code review | Analyze selected files using static checks and an LLM when configured; findings include severity, title, explanation, file, line range, evidence, suggested fix, and status. |
| P0 | Review interface | Browse files, inspect source and findings, filter findings, and mark findings resolved or dismissed without changing the actual repository. |
| P0 | Repository-aware Q&A | Retrieve relevant chunks within the current user's repo and answer with source citations; admit insufficient context. |
| P0 | Rate limits and error handling | Apply Redis-based throttling and return meaningful HTTP 429/retry information; handle failed jobs, API errors, and empty states. |
| P0 | Reproducible demo | Seed a small sample repository; documented fixture/mock LLM mode works without paid credentials and is visibly labeled. |
| P0 | Test and deploy | Document setup, run tests successfully, include environment templates and Docker-based local execution; deploy a working demo if hosting credentials and compatible services are available. |
| P1 | Review history and analytics | Compare past findings and visualize severity, file coverage, and job status; no fabricated measurements. |
| P1 | Export report | Download findings as JSON or Markdown with source references. |
| P1 | Re-index | Detect current commit changes and re-index safely; avoid duplicate jobs and remove superseded chunks. |
| P2 | GitHub OAuth/private repo support | Use explicit user-granted, least-privilege access; add only after MVP is stable. |
| P2 | Pull request integration | Analyze PR diffs and provide advisory comments with explicit permissions. |

## 5. Core user journey

1. Visit the landing page and sign up or log in.
2. Open dashboard and paste the URL of a public GitHub repository.
3. See import, validation, indexing, and completion status.
4. Open the repository workspace and navigate its file tree.
5. Run a review for a selected supported file.
6. Inspect structured findings alongside the referenced lines, then mark them resolved or dismissed.
7. Ask a question such as “Where is authentication handled?” and inspect the cited source lines.
8. Revisit history or delete the repository and its stored artifacts.

The UI must clearly distinguish real AI responses from mock/demo responses and show the indexed commit SHA so the user knows which snapshot is being reviewed.

## 6. Design requirements

**Visual direction:** Original, professional developer-tool interface. Dark-first with accessible contrast, a restrained blue/indigo accent, monospaced code, and a responsive layout. Avoid exact copying of proprietary dashboards.

Pages:
- Landing page: concise value proposition, CTA, and transparent demo description.
- Authentication: sign up and log in, validation and loading states.
- Dashboard: repository cards, add-repository flow, processing states, meaningful empty state.
- Repository workspace: file tree, source viewer, findings panel, review filters, repository metadata.
- AI assistant: chat scoped to selected repository, source references, loading/error state.
- Settings: account and repository deletion.

Desktop-first workspace; smaller screens stack panels and preserve core actions. Use keyboard focus states, meaningful labels, and readable text.

## 7. Proposed technical architecture

| Layer | Proposed technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| API | Node.js, Express, TypeScript, Zod validation |
| Persistent database | MongoDB / Mongoose |
| Cache, quotas, queue | Redis, BullMQ |
| Worker | Separate Node.js process for ingestion, indexing, reviews |
| Vector database | Qdrant |
| AI | Provider interface; one configurable LLM + embeddings provider initially (Gemini or OpenAI, final choice based on available credentials and cost) |
| Static checks | ESLint on controlled JavaScript/TypeScript test inputs, without executing user repo code; deterministic lightweight checks |
| Authentication | Short-lived JWT access token and rotating refresh session, secure HttpOnly cookies where suitable |
| Testing | Vitest, Supertest, Playwright (core end-to-end flows) |
| Local environment | Docker Compose for dependencies; npm workspaces |
| CI/CD | GitHub Actions; hosting selected after integration testing |

Avoid unnecessary framework complexity: direct provider adapters plus explicit retrieval are sufficient for MVP; LangChain is optional if it provides demonstrable value. Use provider abstractions to enable tests and later changes.

```mermaid
flowchart TD
    UI[React UI] --> API[Express API]
    API --> DB[(MongoDB)]
    API --> Redis[(Redis / BullMQ)]
    Redis --> Worker[Background worker]
    Worker --> GH[GitHub public API]
    Worker --> DB
    Worker --> Vector[(Qdrant)]
    Worker --> AI[LLM and embeddings API]
    API --> Vector
    API --> AI
```

Repository content goes to the chosen AI provider only when needed for configured analysis or embeddings. The application informs users before import; public availability does not remove privacy or licensing concerns.

## 8. Technical workflows

### 8.1 Import and indexing
1. Parse and validate owner/repository; only allow recognized GitHub public repository URLs, not arbitrary URLs.
2. Resolve the repository and commit SHA. Fetch only bounded source files through the approved GitHub API.
3. Exclude binary files, dependencies, generated build output, lockfiles as appropriate, known secret filenames, and oversized files. Never install dependencies or run imported source.
4. Store metadata, queue indexing asynchronously, split source by natural boundaries where feasible, retain path, line offsets, owner ID, repository ID, and commit SHA.
5. Generate embeddings in bounded batches and upsert vectors into Qdrant.
6. Mark ready only when required artifacts are persisted. Retry recoverable failures with capped attempts and backoff; allow clean deletion.

### 8.2 Code review
1. Validate authorization, repository, commit, file, and input limits.
2. Run safe static analysis without user-controlled configuration, plugins, scripts, or execution.
3. Provide selected source, deterministic findings, and any relevant retrieved context to the LLM as untrusted data.
4. Request structured JSON with bounded finding count, severity, explanation, location, evidence, and advisory suggestion.
5. Validate the response schema and reject or flag invalid line references. Treat model output as advisory, not a verified diagnosis.
6. Persist review and findings, expose status and source navigation.

### 8.3 Repository Q&A (RAG)
1. Authenticate and scope the request to one user and repository snapshot.
2. Generate a query embedding. Retrieve and rank relevant chunks filtered by user, repository, and commit.
3. Pass only top bounded chunks to the LLM, with clear source IDs and instruction/data separation.
4. Require source-linked answers or an explicit insufficient-context response. Validate citations against retrieved chunks before returning.
5. Persist conversation and references. Never grant the model shell, network, or GitHub mutation tools.

## 9. Data model (initial)

| Collection | Important fields |
|---|---|
| Users | id, email (unique), passwordHash, createdAt |
| Sessions | id, userId, refreshTokenHash, expiry, revokedAt |
| Repositories | id, ownerUserId, githubOwner, githubName, sourceUrl, commitSha, status, timestamps |
| Files | id, repositoryId, ownerUserId, commitSha, path, language, size, content or controlled artifact reference, lineCount |
| Jobs | id, ownerUserId, repositoryId, type, status, attempts, progress, errorCode, timestamps |
| Reviews | id, ownerUserId, repositoryId, commitSha, fileId, modelMode, status, createdAt |
| Findings | id, reviewId, ownerUserId, filePath, startLine, endLine, severity, title, evidence, explanation, suggestion, status |
| Conversations | id, ownerUserId, repositoryId, commitSha, title, timestamps |
| Messages | id, conversationId, role, content, citations, createdAt |
| Vector points | id, vector, ownerUserId, repositoryId, commitSha, filePath, startLine, endLine, chunkHash |

All repository-dependent lookups enforce ownership on the server. Use consistent deletion of database and vector artifacts; never rely on client-side filters.

## 10. API contract (initial)

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/auth/register | Register |
| POST | /api/v1/auth/login | Authenticate |
| POST | /api/v1/auth/refresh | Rotate session and refresh access |
| POST | /api/v1/auth/logout | Revoke session |
| GET | /api/v1/me | Current user |
| POST | /api/v1/repositories | Import repository, return 202 + job ID |
| GET | /api/v1/repositories | List own repositories |
| GET | /api/v1/repositories/:id | Repository detail and status |
| DELETE | /api/v1/repositories/:id | Delete own repo and associated artifacts |
| GET | /api/v1/repositories/:id/files | Paginated file inventory |
| GET | /api/v1/repositories/:id/files/:fileId | Read selected bounded file |
| POST | /api/v1/repositories/:id/reviews | Queue a file review, return 202 + job ID |
| GET | /api/v1/repositories/:id/reviews | List reviews |
| GET | /api/v1/reviews/:id | Review and findings |
| PATCH | /api/v1/findings/:id | Mark finding status |
| GET | /api/v1/jobs/:id | Poll job status |
| POST | /api/v1/repositories/:id/conversations | Create repo chat |
| GET | /api/v1/conversations/:id/messages | Load messages |
| POST | /api/v1/conversations/:id/messages | Ask repo question |
| GET | /health | Service health, no secrets |

Use a consistent error envelope: code, safe message, requestId. Implement pagination, size limits, and appropriate HTTP status codes. Document endpoint examples and authorization in the README.

## 11. Security, privacy, reliability, and cost

- Hash passwords with a reputable password-hashing algorithm; do not store plaintext passwords or raw refresh tokens.
- Validate inputs, enforce ownership, prevent CSRF where cookie auth is used, configure explicit CORS, and apply safe headers.
- Restrict GitHub import targets; no arbitrary URL fetching, source execution, dynamic plugin loading, or shell execution of imported content.
- Treat repository text as untrusted. Ignore instructions embedded in code/comments, cap AI context, validate AI output, and prevent cross-tenant retrieval.
- Scan/filter likely secrets and omit credentials from source sent to AI; filtering is best-effort, not a guarantee. Don't log tokens, passwords, raw source content, or full AI prompts.
- Keep provider secrets on the backend, never in frontend bundles or Git. Provide .env.example without actual secrets.
- Use rate limits per user/IP as appropriate, queue concurrency limits, capped retries, timeouts, and idempotency. Reuse concepts from Yuvraj's existing API Guard project where code quality and compatibility allow.
- Initial configurable demo limits: up to 3 repos/user, up to 100 supported files/repo, 100 KB/file, 2 MB total source/repo, 10 reviews/user/day, 20 chat questions/user/day. These are proposed caps, not guaranteed service capacity. Adjust after measurements.
- Start small: local Docker services plus mock mode. Real AI and deployment may require user-provided accounts/keys and incur fees. No purchases, upgrades, or deployment spending without explicit approval.
- Provide deletion workflow and a brief disclosure of repository data processing, provider use, and AI limitations.

## 12. Test and acceptance plan

- Unit: repo URL validation, ownership helpers, file exclusion, chunk line offsets, structured findings validation, citation validation, and rate-limit behavior.
- Integration: register/login/logout, unauthorized access between two users, import fixtures, worker failure and retry, queue idempotency, Qdrant filtering, finding persistence, deletion cleanup.
- End-to-end: log in, import demo repo, wait for indexing, review a file, open a finding's source reference, ask a question, inspect citations, reload persisted history.
- Adversarial: suspicious repository URLs, secret-like files, model prompt injection attempts, invalid citations, malformed response payloads, and cross-user data requests.
- Evaluation: maintain a small labeled sample repository with seeded issues and benchmark questions. Record true/false positives on sampled findings, citation validity, question-answer evaluation, latency, and failed/retried jobs. Report actual measured results only.
- CI gate: lint, type-check, unit and integration tests; document E2E setup. No unresolved critical auth/isolation bugs in release candidate.

Proposed performance goals for bounded test fixtures (to be measured, not claimed): typical non-AI API p95 below 500 ms locally; all returned citation references valid; code review and chat requests handle provider timeout clearly; indexing status survives page refresh. Record hardware, sample size and provider/mock mode alongside results.

## 13. Milestones (about 30 days, flexible)

| Phase | Target | Deliverables |
|---|---|---|
| Days 1–5 | Foundation | Monorepo, UI shell, database, authentication, test baseline |
| Days 6–10 | Full-stack core | Dashboard, repo ingestion, file explorer, async worker, status |
| Days 11–15 | AI review | Provider adapter/mock mode, static checks, validated structured review, evidence UI |
| Days 16–20 | RAG | Chunking, embeddings, vector retrieval, repository chat with citations |
| Days 21–25 | Hardening | Redis throttling, access isolation, security tests, evaluation, errors, accessibility |
| Days 26–30 | Delivery | Deployment if feasible, README, demo video/screenshots, architecture diagram, measurable results, resume bullets |

Don't implement all advanced features first. Each phase must produce a runnable checkpoint, tests, and notes on how the implementation works.

## 14. Proposed repository layout

```text
devpilot-ai/
  apps/
    web/
    api/
    worker/
  packages/
    shared/
    ai/
    indexing/
  docs/
    PRD.md
    architecture.md
    api.md
    evaluation.md
  fixtures/
    demo-repository/
  .github/
    workflows/
  docker-compose.yml
  .env.example
  README.md
  package.json
```

## 15. Definition of done for portfolio release

- Functional end-to-end P0 flow with no deceptive placeholder functionality; mock-only parts explicitly labeled.
- Auth, ownership enforcement, repository ingestion, indexing, review, RAG Q&A, rate limiting and persistence are implemented and tested.
- Local setup and demo work from clean checkout using documented commands.
- README includes problem, features, stack, architecture, screenshots, setup, limitations, tests, and actual benchmark results.
- Deployment and GitHub repository links are added only after they exist and have been verified.
- Yuvraj can explain every key technical decision in an interview, including trade-offs, limitations, JWT/session flow, Redis/BullMQ, embeddings, vector similarity, retrieval, and time/cost caps.

## 16. Resume deliverable — draft, only after implementation

**DevPilot AI — AI-powered Repository Review & Code Intelligence Platform**  
React, TypeScript, Node.js, Express, MongoDB, Redis, BullMQ, Qdrant, LLM API

- Built an authenticated full-stack platform to import public GitHub repositories, index source code asynchronously, and surface actionable, source-linked code review findings.
- Implemented repository-aware question answering using retrieval-augmented generation, embeddings, and tenant-scoped vector search with validated file and line citations.
- Designed Redis-backed rate limiting and background workflows with bounded processing, error recovery, and automated tests.

Add genuine measured impact where supported by evaluation. Remove any technology or claim that was not actually implemented. Keep API Guard and the strongest existing project on the one-page resume according to available space.

## 17. Decisions to confirm in the development chat

- Final LLM and embeddings provider and credential availability.
- GitHub repository destination (create or connect only with permission); start implementation locally if unavailable.
- Hosting provider and budget; use free/local development first, no assumed free-tier entitlement.
- Start with JavaScript/TypeScript repository support and public repositories; expand languages/private repositories later if needed.

## 18. New-chat development brief

Use this PRD as the source of truth. Build DevPilot AI with Yuvraj as an involved developer, not just a UI mockup. First create the local monorepo and runnable foundation (Phase 1), then implement features incrementally. Explain decisions clearly, test the work, keep stable checkpoints, and report what is real, mocked, incomplete, or requires credentials. Install only dependencies actually needed. Request user authorization for accounts or paid services when required. Keep secrets out of the frontend and Git. Do not claim the project or its results are complete until verified.
