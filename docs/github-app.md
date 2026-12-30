# DevPilot AI v0.15.0 | Windows upgrade and optional GitHub setup

## For v0.9.0, v0.10.0, v0.11.0, v0.12.0, v0.12.1, v0.13.0 or v0.14.0, use Upgrade-Windows.cmd from the extracted archive.

## Manual upgrade from v0.7.x or v0.8.x

This archive includes the v0.7.1 chat fixes. You can skip both intermediate releases.

1. Back up local edits. Extract the ZIP separately. Copy the contents of devpilot-ai into the existing DevPilot folder that contains package.json and docker-compose.yml. Keep the same directory, Compose project name, .env, .env.github if present, .git and volumes. Do not copy into API Guard.
2. With Docker Desktop running, open PowerShell in that existing DevPilot folder. Run `docker compose up -d --build`. This build installs the dependencies inside Docker. It uses the optional env file syntax in Compose 2.24+.
3. Hard-refresh http://localhost:4000 and check http://localhost:4000/api/v1/meta for version 0.15.0. The githubApp flag stays false until you complete the optional setup. Sign in with your existing email. No fresh import is required.
4. In Repository assistant, submit a question with Enter. The sent text should appear in chat immediately. Start typing a second question before the answer arrives. The draft should survive. A rejected send restores the original if the box is empty.

A restart clears temporary PAT connections. The old token field still works for a session. Branches and PRs on GitHub are independent of this upgrade. Do not delete repositories or remove volumes during an upgrade.

To show workflow runs on PRs, use Actions read access on the selected repository if needed. Missing access can leave this optional panel unavailable. See [project checks](validation.md).

## Optional GitHub App for persistent access

Use your own trusted instance. This guide assumes the Docker URL above. Never send a client secret, token, storage key or .env file to chat or commit it.

1. Visit https://github.com/settings/apps/new and register a personal GitHub App with a unique name. Use http://localhost:4000 for Homepage URL. Use exactly http://localhost:4000/api/v1/github/callback for Callback URL. Enable expiring user tokens. Leave device flow and automatic user authorization during installation off. Disable active webhooks. Set installation availability to your own account.
2. Under Repository permissions choose Contents and Pull requests with read and write. Keep default metadata access. No organization permissions are required. Save the app. For a no-publication test choose only a small, non-sensitive public repository that you own.
3. From the app settings, note the app slug from its public URL https://github.com/apps/your-slug and the Client ID. Generate a client secret. If GitHub requires a private key before installation, generate one and secure the downloaded PEM outside the project. DevPilot uses the Client ID and client secret. Never paste a PEM, numeric App ID or PAT into this setup script.
4. Run `node scripts/setup-github.mjs` from DevPilot on your computer. Provide the slug, Client ID and client secret when prompted. Secret typing is hidden. The script uses Node built-ins, generates a random 32-byte storage key locally and creates .env.github once. It does not change the main .env. Keep this file private and backed up in an encrypted location. If your folder is synced by OneDrive, treat the synced copy as sensitive too.
5. Run `docker compose up -d --build` and check githubApp is true in the metadata. You can do steps 1–4 before the initial upgrade build if you prefer a single rebuild.
6. Use the existing DevPilot email login, then Overview → Link GitHub. Verify the app and account before authorizing. Back on Overview choose Install GitHub App. Select only the intended repository on GitHub. Return to DevPilot, open the imported repo and choose Pull requests → Connect repository. This step does not create a branch or PR.
7. Sign out and try Sign in with GitHub. It works only for a previously linked ID. Rebuild or restart the API, sign in again and verify the repository still shows GitHub App. An existing PR can be checked using Refresh PR status without publishing anything.

## Sync and PR history

Sync latest reads the current default branch of a public GitHub import. Optional Sync on open checks when the repo is opened from Overview or the sidebar, with a one-minute cooldown after a successful sync and eight attempts per hour per user. There is no continuous webhook listener. Demo fixtures and OpenAI mode are excluded. Public imports use the existing importer and its rate limits. GitHub App user credentials are not sent to the worker.

A new commit starts a separate conversation and resets Gemini sharing for that snapshot. Enable semantic search again only if you consent to sharing eligible files. Old source and chat records are retained until repository deletion. Only the active snapshot is used for new chat and code review. Old proposals remain visible. Create new changes against the current revision. Old published PRs still allow status refresh and guarded rollback. An unsuccessful download leaves the previous active source in place.

Open the Pull requests tab to track the selected open PR. It refreshes roughly every 90 seconds while visible, connected and idle. Errors pause automatic refresh. The approval checkbox also pauses it to avoid changing a decision in progress. Draft status is separate from merged or closed status. Use the manual button for an immediate check.

## Security and recovery

The GitHub App uses the web authorization flow with state, PKCE and a short-lived browser binding. Expiring user tokens are encrypted using AES-256-GCM before database storage. The API refreshes access on demand. Disconnect disables that repository's app binding. Unlink removes the local account credentials and GitHub sign-in link. To revoke provider-side access use GitHub's Authorized GitHub Apps settings and review installations. A temporary fine-grained token is still memory-only and cannot renew automatically.

Reconnect from Overview if authorization expires or is revoked. Preserve GITHUB_APP_STORAGE_KEY when rotating the client secret. If the storage key is lost, reauthorize with the same account. A deployment with several API replicas needs shared OAuth state and refresh locking before use. This release targets a single local API process. A live GitHub App installation and Docker deployment require your own environment.

Developer references
- https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
- https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens
