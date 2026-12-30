# Test a proposed change

A syntax check parses the changed source. GitHub verification compares the snapshot and selected files. Project checks build a temporary copy with those edits applied together. A green build can still produce a broken UI. Look at the individual results and test the behavior you care about.

## Windows

1. Start Docker Desktop with Linux containers and the DevPilot Compose stack. Use Node 22 or later. The updater starts the background helper. To launch again use **Start-DevPilot.cmd** in the updated folder. It starts the Docker services and local helper, then opens the app on Windows. There is no Windows login task. **Stop-Validation.cmd** stops the background helper after its current job. For foreground diagnostics use Start-Validation.cmd alone and stop with Ctrl+C. On other platforms run node scripts/validator.mjs there.
2. On localhost port 4000, open **Pull requests** in your repository. Choose a saved proposal and inspect each selected diff.
3. Only for a repository and edits you trust, choose **Check changes**. This verifies the selected GitHub files and runs npm scripts in Docker. The result updates automatically. Open **Technical details** for the full comparison. Export the current result as JSON if needed. The panel lists up to three earlier attempts. Failure messages are truncated. Inspect reports for private information before sharing.
4. Setup and build must pass. Lint, type checking and tests must pass when present. A skipped step gives no evidence about that aspect. For a dashboard subtitle, check wording, placement, contrast and wrapping on narrow and wide screens. Confirm that data still loads and existing controls work.
5. A new forward draft PR requires a passing report matching the proposal, revision, original files and replacements. It expires after 24 hours. A new attempt supersedes the old one. Review the diff and approve publishing separately. Publishing can trigger external automation. Merging stays on GitHub.
6. After publication, **Refresh PR status** also requests recent GitHub Actions runs on the PR head commit. No runs, unavailable access and skipped checks are distinct from success. Review required checks on GitHub before merging.

This gate applies to new forward PRs created here. Downloading a patch, using the separate local Git companion, closing a PR and creating a revert follow their existing controls. Test reverts before merging.

## Compare, fix and re-run

Checks first run on the original commit, then on the exact proposed edits. The helper first downloads the pinned public archive on the host with a 35-second deadline and one IPv4 retry for transient errors. It keeps the compressed bytes in memory for both passes. If unavailable, each container tries GitHub directly. Extraction and project code execution stay in Docker. Each pass uses a fresh container and dependency installation, so expect two installs. The active phase and step update during the run. A failed original setup stops both passes. If the same lint output appears on both sides, inspect the matching logs. A new failure needs investigation. Skipped tests provide no assurance. The selected proposal must pass all available checks even if the original had errors.

Older reports are retained. A failed v0.11 report with its selection intact can be used to preview a repair immediately. A previous passing report needs a new comparison before publishing.

- The automatic local preview uses no AI and writes nothing to GitHub. Choose **Review fix** and inspect the corrections, then choose **Apply fix & re-run** to create a separate revision and test it. A changed selection or obsolete report requires a fresh check. For supported unused-variable diagnostics it checks the exact path, line, column and identifier against the edited syntax tree. It can remove unused named imports while preserving module side effects and omit an unused state value while keeping the setter. Uncertain cases are left for review. No ESLint rules are turned off.
- **Suggest fix with Gemini** needs consent for this snapshot plus explicit sharing of the selected proposed files and failure details. This spends one change request. Check both for sensitive data first. Review AI output carefully. If errors occur in a file outside this selection, prepare another proposal that includes that file.
- Both options create an independent proposal in history. Read the original edits and each correction in order. **Check changes** verifies the selected files on GitHub and repeats both passes. Creating a draft always needs separate approval.
- Helper heartbeats keep a running job active. A lost connection lasting a minute marks the run interrupted. Keep Docker Desktop running. To retry after a restart use Start-DevPilot.cmd and select the same proposal again.

## Scope and limits

Use this feature only with trusted local accounts, trusted code and a trusted Docker engine. Keep DevPilot on loopback. Anyone with access to this instance who can verify a proposal can request local execution while the helper is active. Docker limits reduce risk but cannot make untrusted code safe. The API generates a temporary credential on boot. The helper reads it using Docker Compose. No Docker socket is mounted in the API or check container.

The helper downloads a public GitHub archive pinned to the snapshot, up to 24 MB compressed. Use a single npm project at the root with package.json, a build script and a v2 or v3 package-lock.json. Use registry.npmjs.org dependencies with integrity fields. Workspaces, private packages, symlinks, tracked node_modules and .npmrc are unsupported. Dependency preparation uses npm ci with lifecycle scripts disabled. Packages needing postinstall may fail. The helper disconnects the Docker network and checks the result before applying changes and running scripts.

The helper runs npm run lint, a typecheck, type-check or check:types script (or local tsc with --noEmit when tsconfig.json exists), npm test and npm run build. These steps use the project's own scripts, which may be incomplete. No local .env or DevPilot credentials are passed in. Projects needing a backend, secrets or an online build may fail. A public file committed in Git is still part of the archive.

The disposable Node 22 container runs as a non-root user with a read-only root filesystem, temporary storage, one CPU, 1536 MiB of memory and 128 processes. Each project command has 90 seconds. One check runs at a time. A job expires after 45 seconds unclaimed or 32 minutes once claimed. If interrupted, wait for the old job to expire or restart the API and helper.

## Troubleshooting

- If the helper is offline, confirm Docker Desktop is running and open the helper from the same project directory as docker-compose.yml. Wait for Ready and retry. Use port 4000.
- For setup failures, check public archive access, lockfile consistency and Docker access to GitHub and npm. The first run may download the Node image. A timeout can require a second attempt.
- A failure may have been present before the edit. Compare with the same baseline in a separate trusted checkout. If the selected files or base changed, verify again and run a fresh check.
- For unsupported projects, use **Download patch** and the project's normal checks in a trusted environment. Unsupported projects cannot publish new forward drafts through this screen.

## Developer checks

Run npm test and npm run build. Run node tests/validation-smoke.mjs with Node on Linux to exercise the fixed test fixture with simulated Docker transport. For the disposable Docker test use node tests/validation-smoke.mjs --docker on Linux with Docker. Both use a local archive fixture with one valid and one deliberately invalid edit. They do not test public GitHub connectivity. No production fallback executes projects on the host.
