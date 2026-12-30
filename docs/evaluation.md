# Development checkpoint evaluation — 24 December 2026

Environment: Linux workspace, Node v24.24.0, npm 11.21.3, local JSON/in-memory test store, in-process queue, deterministic demo. No live model calls or paid services were used.

| Check | Result | Scope |
|---|---|---|
| `npm test` | 11 passed, 0 failed | Unit, HTTP integration and simulated provider contract tests |
| `npm run build` | Passed | TypeScript frontend check + Vite build |
| `node tests/browser.mjs` | Passed | Actual headless Chromium: signup, sample import, review, chat, source citation navigation, responsive mobile overflow, return to dashboard |
| `npm audit` | 0 reported vulnerabilities | Installed dependency versions at check time, including dev dependencies; not a code security audit |
| Live public GitHub ingestion | Not verified | External API connectivity/token needed |
| MongoDB / Redis / BullMQ / Qdrant integration | Not verified | Docker not available in development environment |
| Real LLM and embedding responses | Not verified | No user-supplied provider key; network responses simulated in contract test |
| Hosted service / load testing | Not done | Requires configured deployment and real workload |

## Evaluation fixture

Sample Express source includes intentionally planted dynamic evaluation and interpolated query patterns. The tests assert exact source evidence, invalid reference rejection, file filtering, tenant isolation for file/review/job/conversation IDs, password verification, persistence, and deletion. The actual browser test confirms the demo workflow and that the app can be navigated without client exceptions. Demo output is explicitly labeled and based on local excerpts, not LLM generation.

## Future benchmark (do not report as completed)

Create a labeled dataset of source files plus expected findings; measure precision/recall with human review. Evaluate at least 20 repository questions with expected paths/ranges, report citation validity and answer correctness separately. Test live provider timeout/error behavior, concurrent queue load, verified cross-tenant isolation, and p50/p95 latencies on specified hardware and model. Report measured numbers only.
