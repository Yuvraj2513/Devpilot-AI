# API quick reference

Base `/api/v1`. Mutations require `Content-Type: application/json` and `X-DevPilot-Request: 1`; browser requests must match `APP_ORIGIN`. Authentication uses HTTP-only cookies returned by register/login. Standard errors: `{code,message,requestId}`. Rate limits return 429 with Retry-After. Methods:

| Method | Path | Body / result |
|---|---|---|
| GET | `/meta` | mode, storage, queue |
| POST | `/auth/register` | email/password, min 10 chars |
| POST | `/auth/login` | email/password |
| POST | `/auth/refresh` | rotate refresh session |
| POST | `/auth/logout` | revoke session |
| GET | `/me` | current user |
| GET | `/repositories` | owned repositories |
| POST | `/repositories` | `{demo:true,consent:true}` OR `{url:"https://github.com/owner/repo",consent:true}`; returns 202 + repository/jobId |
| GET | `/repositories/:id` | snapshot and state |
| DELETE | `/repositories/:id` | remove owned artifacts (blocks active indexing/review) |
| GET | `/repositories/:id/files` | bounded inventory, without source content |
| GET | `/repositories/:id/files/:fileId` | matching file source |
| POST | `/repositories/:id/reviews` | `{fileId}`; returns 202 + review/jobId |
| POST | `/repositories/:id/changes` | `{fileId,kind,sourceId,index,geminiConsent:true}` for an owned message citation (zero-based index) or finding. Returns a single proposed edit. |
| GET | `/repositories/:id/reviews` | review history |
| GET | `/reviews/:id` | review and findings |
| PATCH | `/findings/:id` | `{status:"open"|"resolved"|"dismissed"}` |
| GET | `/jobs/:id` | job state/progress |
| GET | `/repositories/:id/conversations` | persisted chat list |
| POST | `/repositories/:id/conversations` | create/reuse repo conversation |
| GET | `/conversations/:id/messages` | message history |
| POST | `/conversations/:id/messages` | `{question}`; user + assistant messages with citations |

`GET /health` is a basic liveness check, not dependency readiness. Unauthorized resource IDs return 404.

Gemini chat, review and change requests require `geminiConsent:true`. The browser remembers the user choice per imported snapshot. The separate indexing route still requires `consent:true`. See [local changes](changes.md) for the Git companion.

## GitHub workflow

All paths below are relative to `/api/v1/repositories/:id/pulls`. Use the same session and mutation header as the rest of the API. Only the owner of the imported snapshot can access its history.

| Method | Suffix | Purpose |
|---|---|---|
| GET | (none) | Current GitHub login and saved proposals, newest first |
| POST | /connect | JSON token field containing a short-lived, fine-grained GitHub token |
| POST | /disconnect | Forget the session credential for this repository |
| POST | /:changeId | JSON action field, one of verify, publish, refresh, close, revert. Publish, close and revert require approved set to true. |

The change endpoint now returns proposalId. The server reconstructs the edit from the saved proposal and owned snapshot. Client-provided paths, GitHub endpoints, branch names and replacement content are rejected on the PR action route.

## v0.8.1

- GET /meta includes githubApp readiness.
- POST /github/link starts account linking with a DevPilot session. POST /github/login is for linked users. GET /github/callback consumes the browser-bound flow.
- GET /github returns the linked username and install URL. POST /github/unlink removes local GitHub credentials.
- POST /repositories/:id/pulls/app verifies ownership, permissions and installation selection. POST /repositories/:id/pulls/disconnect clears the selected connection.
- POST /repositories/:id/sync queues an owner-scoped public snapshot refresh. GET /repositories/:id shows status, lastSyncAt and syncError.

See [GitHub App configuration and behavior](github-app.md).
