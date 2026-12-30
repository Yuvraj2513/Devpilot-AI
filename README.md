# DevPilot AI
 
See the [demo and deployment checklist](docs/finalization.md) for duplicate PR handling, supported workflows and the private HTTPS preview.
## v0.15.0 · From a code question to a reviewed change

Import a repository and ask the assistant how it works. Open the cited code, request a targeted change and review the proposed edits. If you only need an explanation, stop after reading the answer.

The upgrade starts the background helper. Use **Start-DevPilot.cmd** after a restart to launch the stack and helper together. Use **Stop-Validation.cmd** to stop background checks. Only use this on a trusted local machine. A passing report for the selected edits is required before creating a new forward draft PR. The [checks guide](docs/validation.md) describes supported npm projects, limits, skipped steps and recovery.

### Daily use

- Start Docker Desktop, then double-click **Start-DevPilot.cmd**. It runs Docker Compose and launches the local validation helper.
- **Check-DevPilot.cmd** reports running containers, Redis and Mongo pings, API version and the helper heartbeat. Provider access and worker job processing need separate tests.
- After active checks finish, **Stop-DevPilot.cmd** stops the helper and Compose services while retaining volumes.

### Review a proposed change

1. Open **Pull requests**, select the proposal and review the edits. For trusted code, choose **Check changes**. DevPilot verifies the selected GitHub files and runs the project scripts on the original and edited code in separate Docker containers.
2. If **Review fix** appears, inspect the proposed correction. **Apply fix & re-run** creates a separate revision and checks it. **Technical details** opens the comparison, logs and report export.
3. Review skipped checks and try the changed behavior yourself. Choose **Prepare draft PR** to review the destination. Only **Create draft PR** publishes a branch and draft to GitHub.

See [release verification](docs/release-checks.md) for coverage and limitations.

### Windows upgrade from v0.9.0, v0.10.0, v0.11.0, v0.12.0, v0.12.1, v0.13.0 or v0.14.0

Start Docker Desktop. Extract the entire ZIP outside your existing project, open **Upgrade-Windows.cmd** and confirm your existing DevPilot directory. The helper checks for conflicting local edits and backs up replaced files before running the Docker build. It requires Node 22 or newer. Keep your existing project path, .env, .env.github, .git and Docker volumes. See START-HERE.txt in the release for recovery steps.

### Try a change set

Open **Changes** in a GitHub repository in Gemini mode. Choose 2–4 files, enter a focused instruction and approve sending the selected files. Review the generated diffs in **Pull requests**. You can download a local patch or verify a selection for a single draft PR. [Examples and limits](docs/change-sets.md).

Chat now explains missing consent next to the input. Theme and snapshot preferences remain local to your browser. Chat usage and change proposals have separate limits.

For a new connection, follow the [GitHub App guide](docs/github-app.md).

## GitHub draft pull requests

Keep the existing DevPilot directory, .env and named volumes. After using the upgrade helper, refresh http://localhost:4000. Check /api/v1/meta for version 0.15.0. The Docker image installs its own dependencies. You can skip host npm ci for the Docker-only GitHub flow.

Open an owned public GitHub import and choose **Pull requests**. Read the [GitHub walkthrough and limitations](docs/github-pr.md) before connecting. The draft workflow uses the Docker validation helper and does not require a local Git clone. Local Git changes and stashes are independent of the saved proposals. The GitHub and Gemini integration tests use simulated providers.

## Local change workflow

Gemini consent now stays on this browser for the signed-in user and imported snapshot. Clear the checkbox to stop future requests. Indexing all eligible files requires a separate selection. Chat and review suggestions can become a one-file diff. The optional local companion verifies your Git clone, applies on a new branch, and pushes only after separate approval. [Windows walkthrough, limits and recovery](docs/changes.md).

## Gemini setup

Keep your existing Compose project directory and .env. Copy the contents of devpilot-ai into that directory, replacing source files. Set AI_MODE=gemini and GEMINI_API_KEY in .env only. Use an unbilled free-tier project. Never share .env or paste keys into commands. Run docker compose up -d --build then docker compose exec -T api node scripts/gemini-check.mjs. This optional test sends a fixed prompt and uses one generation request. Open http://localhost:4000 and hard refresh. The stack:up and stack:check commands below are demo-only.

Gemini 3.1 Flash-Lite receives review excerpts (first 500 lines or 30,000 characters, whichever comes first) or a question and matching source passages after confirmation. Free-tier inputs may be used for product improvement. Only process non-sensitive code. Secret filtering is incomplete. Existing demo imports can be used directly. Gemini uses local keyword retrieval until you enable semantic search in Repository assistant. See docs/semantic.md. A quota error stops the request. No paid fallback. To return to demo set AI_MODE=demo and run docker compose up -d again.

## Demo setup
 
Run `npm run stack:up` with Docker Desktop running and port 4000 free from the extracted project root. No host npm install required for Docker. This creates .env only if missing, builds containers and checks the demo flow with a temporary account. Use a fresh folder with default demo settings. Open http://localhost:4000 after PASS. Existing JSON accounts stay separate. Use `npm run stack:check` to repeat or `npm run stack:down` to stop while keeping volumes. Docker integration remains unverified here.

**Repository intelligence, with evidence.** A full-stack + AI portfolio project for developers who want to understand public repositories, review source, and ask focused questions. Built from the [PRD](docs/PRD.md).

> **Current release: 0.15.0 development checkpoint.** The local demo is functional; live provider and Docker-service adapters are implemented but require integration testing and configuration. Do not publish as a market-ready SaaS yet. Demo mode does not generate AI answers: it runs deterministic checks and retrieves matching code excerpts.

## Start in 4 minutes (Windows/macOS/Linux)

Install Node.js 22 or newer (LTS recommended) and npm. Extract this project, then open its root folder in VS Code / terminal.

```bash
npm ci
npm run dev
```

Open **http://localhost:5173**. Create an account (10+ character password), choose **Import repository**, tick the processing consent, then choose **Load sample repository**. Wait until Ready. Select `server.js`, run a review, click its warning to highlight source lines, then open Repository assistant and ask “Where is the calculate route?”. You can also review `users.js` for another intentionally planted risk.

No API key, Docker, MongoDB or Redis is needed for this local mode. Local data lives in `.data/store.json`. The access-token secret is generated at API startup unless configured; browser sessions can refresh using stored refresh tokens. Never commit `.data` or `.env`.

## What you can use now

- Register / sign in / sign out with hashed passwords and rotating refresh sessions.
- Repository dashboard, search, import progress and deletion.
- Public GitHub importer (requires GitHub API connectivity; supports bounded text files); built-in sample fixture works offline. Never runs imported code.
- File viewer, static review (source-linked findings), severity filtering, finding status and review history.
- Repository-scoped demo conversation with source citations and history.
- Optional OpenAI API + Qdrant embeddings/retrieval adapter, MongoDB adapter, Redis/BullMQ worker and quotas.
- Environment template, Docker local integration stack, CI workflow, API docs and automated tests.

## Architecture

React + TypeScript → Express/Node.js (ESM JavaScript) + Zod → MongoDB or local JSON → Redis/BullMQ or local queue → GitHub snapshot → deterministic checks / configured LLM → Qdrant (live mode only).

See [architecture and trade-offs](docs/architecture.md), [API contract](docs/api.md), and [evaluation](docs/evaluation.md).

## Local integration stack using Docker

1. Copy `.env.example` to `.env` (`Copy-Item .env.example .env` on PowerShell; `cp .env.example .env` on macOS/Linux). Set a strong `JWT_SECRET` (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`).
2. Run `docker compose up --build`. This starts MongoDB, Redis, Qdrant, API with bundled frontend, and separate worker. Browse http://localhost:4000. This Compose file is **for local integration**, not public deployment. Data services are not published on the host.
3. Leave `AI_MODE=demo` initially. To stop: `docker compose down`. To delete local DB volumes (destructive): `docker compose down -v`.

## Live AI (optional, developer's own key)

Use the Docker integration stack or independently configured MongoDB/Redis/Qdrant. Set `AI_MODE=openai`, `OPENAI_API_KEY`, a compatible JSON-mode model in `OPENAI_MODEL`, and a compatible embeddings model/dimension. Set `QDRANT_URL`; the Compose stack overrides it to its internal hostname. Restart API and worker, then import a fresh repository in live mode. Imported source excerpts and questions may be transmitted to the configured AI provider. Provider usage may incur fees. Never paste secrets into frontend code, Git or a public chat. Do not change AI mode for an already indexed repository; delete/re-import it first. Provider configuration, vector indexing and live responses require real credentials and integration verification.

## Commands

```bash
npm ci                  # install exact locked dependencies
npm test                # unit + HTTP integration tests
npm run build           # TypeScript check + Vite production build
npm run dev             # local API + UI
npm start               # serve API and built frontend (APP_ORIGIN=http://localhost:4000)
npm run worker          # Redis/Mongo worker, when configured
npx playwright install chromium --only-shell
npm run test:browser    # starts isolated local API, tests browser workflow
```

## Release status and roadmap

The current milestone validates the local vertical slice. Remaining work before a market release: live GitHub/API/provider tests, Docker integration, durable retry/idempotency, production security and cost controls, account deletion and recovery, accessibility/E2E expansion, dependency audit, measured evaluation, hosted deployment, and feedback. Private repositories and organization-wide installation management remain outside this release. No release benchmark, guaranteed detection accuracy, or paid service is claimed.

For a portfolio: publish to your own GitHub after verification, document actual test results, add a demo video, and be prepared to explain the architecture; only then update resume with implemented features.

## Reading workspace update

Keep the existing .env, Docker volumes and Compose project name. Merge source into the same project directory after saving any local edits. Run `docker compose up -d --build` then hard refresh. No reindex is needed for existing Gemini indexes. For host development, run npm ci again to install react-markdown.

Gemini follow-up memory starts off. If enabled, at most four recent messages from this repository conversation (600 characters each) can accompany a question. Previous questions can inform retrieval. History is context only. Related source links are heuristic matches in JS/TS files, displayed separately from model citations. Check all claims against source. Highlighting uses a lightweight token pattern, not a full language parser.

Automated tests use simulated provider responses. The new live Gemini path needs a local smoke test.
