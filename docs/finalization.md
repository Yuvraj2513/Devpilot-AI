# DevPilot AI v0.15.0 release checklist

## What to demonstrate

1. Open a public repository you own. Ask where data is fetched and follow a citation back to the exact lines. Ask a follow-up about an error case.
2. Review a finding and inspect the proposed edit. The code is still a suggestion. Check its behavior yourself, especially when tests were skipped.
3. In the trusted desktop edition, choose **Check changes**. GitHub file verification and two Docker runs compare the original code with the proposal. Use **Review fix** when available. Review the corrected proposal before approving any publication.
4. An existing draft is enough for a demo. Open it from history instead of creating another one. A passing build cannot guarantee that the UI works or that the backend is reachable.

## Duplicate protection

Before a new forward draft is published, DevPilot compares the selected paths and final file bytes with open same-repository devpilot/ branches targeting the same base. It compares Git blob IDs, independent of titles, timestamps and proposal IDs. It handles modified files, including multi-file changes. When an exact match exists, **View existing PR** opens it. Closing a PR in GitHub allows a new proposal to be checked again. This feature never closes or merges anything. Old history may need **Refresh PR status** after a manual close.

The check stops if GitHub is unavailable, if more than 25 matching branch candidates require inspection or if five full pages of 100 PRs are exhausted. This protects against excess API calls. It does not cover renamed files, forks, unrelated branch prefixes, equivalent rewrites with different bytes, or simultaneous publishes across multiple independent servers. Use a single API instance.

## Private hosted preview

The full workflow remains local. The optional Compose overlay runs a deterministic demo with a separate database. It disables the desktop runner and external AI and GitHub credentials. It is intended for a supervised demonstration behind an access-controlled HTTPS proxy on an isolated server. It is not a public SaaS configuration. Use the sample repository. Visitors with access can register and create data.

On a separate host, extract a clean release and enter devpilot-ai. Do not copy the desktop .env, .env.github, GitHub credentials or application data. Install Docker Compose and configure an authenticated HTTPS reverse proxy to 127.0.0.1:4000. Set the real origin without a trailing slash. Run once from a clean server directory with no existing .env or .env.github.

```sh
test ! -e .env && test ! -e .env.github || exit 1
umask 077
printf 'PREVIEW_ORIGIN=https://your-preview.example.org\nPREVIEW_JWT_SECRET=%s\n' "$(openssl rand -hex 48)" > .env
# Edit PREVIEW_ORIGIN in .env before proceeding.
docker compose -p devpilot-preview -f docker-compose.yml -f compose.preview.yml config --quiet
docker compose -p devpilot-preview -f docker-compose.yml -f compose.preview.yml up -d --build
curl --fail http://127.0.0.1:4000/api/v1/meta
```

Confirm version 0.15.0, demo mode, mongodb, redis, githubApp false and helperReady false. Verify sign-up, sample import, review and citations over HTTPS. The meta endpoint alone does not prove worker readiness. Keep ports 4000, 27017, 6379 and 6333 private. Never mount the Docker socket in the web service. The proxy must limit access and request rates. Stop with the same Compose command using stop in place of up -d --build. Preserve volumes. For rollback restore a tested backup of code and data together.

## Before a public launch

Verify the actual host, proxy, origin, rate limiting, abuse prevention, backups and restore, service monitoring, quota limits and credential rotation. Test external providers with authorized accounts on a separate staging deployment. A hosted validation service needs a separate isolated runner with user authorization, quotas and resource limits. Do not expose the local helper to public users.
