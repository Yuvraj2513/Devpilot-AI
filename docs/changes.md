# Review a change in your local clone

## Upgrade on Windows

Back up local edits first. Extract the full ZIP separately. Copy the contents of its devpilot-ai folder into the existing DevPilot folder. Preserve your existing .env, .git and Docker volumes. Do not copy DevPilot into the repository you want to edit.

In PowerShell from the DevPilot root, with Docker Desktop running and Node 22+ installed, run

```powershell
npm ci
docker compose up -d --build
```

The first command installs the local syntax parser and development tools. The second rebuilds the app and keeps its named volumes. Open http://localhost:4000 and hard-refresh. The optional Git companion accepts only that exact browser origin. Use Git with an existing GitHub login and write access to the repository. Never paste Git credentials or Gemini keys into the change panel.

## From a suggestion to a branch

1. In a GitHub import, enable **Allow Gemini** once. The choice is stored per user, repository and commit in this browser. Uncheck to revoke future sharing. Full index builds have separate one-use consent. Use only code you can share with Google and keep billing disabled if you require free-tier use.
2. Ask for a focused change, such as “src/App.jsx:33-72 Prevent overlapping dashboard requests and clean up on unmount.” Check the cited lines. Select the appropriate source and choose **Prepare change**. For a finding, open **Suggested fix**. Each proposal sends the suggestion and up to 180 surrounding source lines to Gemini. Each attempt uses generation quota, with a separate app limit of ten attempts per user per 24 hours.
3. Read every removed and added line. Check for altered behavior, unexpected network calls or new dependencies. This is a new, structured draft based on the suggestion. It may differ from the example in chat.
4. In another PowerShell terminal, still in the DevPilot folder, start the companion with the actual path to your trusted local Git clone. A GitHub ZIP download lacks the .git folder and will not work.

```powershell
node scripts/git-bridge.mjs "C:\Projects\api-guard-frontend"
```

5. Paste the temporary code only in **Changes → Local pairing code**. It grants write and push capability for that clone. Keep it private. The helper listens on 127.0.0.1:4818, accepts this code for one hour and holds the pending proposal in memory. Ctrl+C disconnects it. Keep the tab and terminal open through push.
6. **Verify change** checks the GitHub origin and push URL, snapshot commit, clean working tree, tracked file, source hash, exact lines and JS/TS syntax. It accepts one small replacement in an existing JS, JSX, MJS, CJS, TS or TSX file with a simple path. Symlinks, hard links, hidden paths and generated folders are excluded. Credential detection is heuristic. No automated check establishes correctness.
7. **Apply to local branch** rechecks the source, switches the clone to a new devpilot/ branch and writes that file. The base branch stays intact. Inspect `git diff` in your clone. Test the change in your trusted project, for example with its documented build and test commands. The companion does not launch project tests or install packages in your clone. Local Git hooks and credential helpers can still run.
8. Only after testing, check the approval box and choose **Commit & push branch**. This commits just the approved file and pushes that branch to origin with your local Git credentials. Publication may trigger CI. Open GitHub to review or create a pull request. Merge separately. The imported snapshot stays fixed. Avoid deleting it if you need its conversation or reviews.

## If something interrupts the flow

- If Git reports a dirty tree, preserve existing work first. Use a separate clean clone if needed. Compare `git rev-parse HEAD` with the snapshot commit. For old snapshots, use a clean clone at the same commit or import the updated source after preserving the old workspace.
- If a syntax or source check fails, discard the proposal and ask for a smaller edit on the exact lines. JS/TS parsing does not run a project type check or exercise runtime behavior.
- If authentication fails during push, your local commit remains. Sign in to GitHub with your usual Git tools and retry from the tab. The companion rechecks the commit before retrying.
- If you refresh or close the workspace after Apply, the branch and local changes remain. Inspect `git status`, `git diff` and `git log -1` before continuing in Git. To abandon a change, preserve any work you want to keep before discarding just that file in your editor. Never reset an entire working tree for this.
- Pair only on a trusted machine with your own DevPilot running at localhost:4000. Stop the companion when finished. It needs no Docker socket, host drive mount or server-side GitHub write token.

## Developer checks

Run `npm test` and `npm run build`. With ports 4000 and 4818 free and Playwright Chromium available, run `node tests/changes-browser.mjs`. It uses a simulated model and a temporary Git fixture. The isolated POSIX Git test pushes to a local bare repository only.
