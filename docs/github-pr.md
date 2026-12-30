# Publish a reviewed change

## Choose a test repository

Use a small public repository you own on GitHub. Start with a harmless JS or TS edit and no deployment workflow. Publishing a branch exposes the change publicly and can start CI or paid automation. Check your own GitHub settings first. The app does not merge, force-push, or delete GitHub branches. The local validation helper executes approved project scripts in Docker.

## Connect a repository

Use the [GitHub App](github-app.md) for persistent authorization. If you already see Connected as your username with GitHub App, keep that connection. See the [multi-file guide](change-sets.md) for file selection and patch export.

### Alternative temporary connection

1. Open your trusted DevPilot instance at http://localhost:4000 and select the imported repository. Open **Pull requests**.
2. Follow the fine-grained token link. Set a short expiration and choose your own account. Select **Only select repositories** and just this repository. Set **Contents** and **Pull requests** to read and write. Keep default metadata access. Do not grant unrelated permissions.
3. Paste the token only in the masked DevPilot GitHub field. Choose **Connect GitHub**. Check the displayed username and destination. Do not paste it into chat, Gemini, a URL or the import token setting. Never use a public or untrusted DevPilot instance for this.
4. Disconnect after use. The token goes to the DevPilot API, stays in process memory for one hour per session and repository, and authenticates requests to api.github.com. Restarting the API or logging out clears the connection. Disconnect does not revoke the token at GitHub. Revoke it in GitHub settings if no longer needed or exposed.

## Prepare, verify and publish

- In Gemini mode, ask for a specific improvement and use **Prepare change** on a cited response or finding. This consumes a generation request. **Review for draft PR** opens the saved proposal. Earlier v0.6 previews were ephemeral. Generate a new proposal to use this flow.
- Inspect each line in red and green. For trusted code, **Check changes** runs npm scripts in Docker after checking ownership, default branch, revision, file type and bytes. The API parses syntax locally and checks for likely credentials. It cannot establish runtime correctness, project types, dependency compatibility or safety. Run project tests before merging.
- Follow the [project checks guide](validation.md). Run checks for the exact verified selection and inspect the report. A passing build is mandatory for new forward PRs.
- Only after reviewing the diff, select **Prepare draft PR** and confirm with **Create draft PR**. DevPilot creates one commit with the selected files on a fresh devpilot/ branch. GitHub may reject the operation due to rules, permissions or token expiration. Check partial results before retrying the same proposal. A failed PR creation can leave a public branch. Open the PR link to check CI and manage merging on GitHub.
- **Refresh PR status** synchronizes the selected record. A changed default branch blocks stale proposals. The repo view remains a snapshot. Removing an import also removes local proposal history. Preserve history before replacing an import.
- **Close pull request** stops an open proposal and leaves the remote branch intact. For a merged PR, review the inverse of the saved diff, then choose **Create revert PR**. This creates a second draft against the current default branch only if each target file still exactly matches its prior edit and the original PR head is unchanged. Review and merge separately. Handle conflicts and subsequent edits manually.

## Scope

This checkpoint supports a single API process, personal public repositories, one to four existing supported files and one revert PR per merged proposal. The GitHub App connection can survive a restart. The temporary personal token connection lasts up to one hour and clears on restart. The app does not automatically merge.

The automated tests use an in-memory GitHub REST fixture. Real GitHub credentials, permissions, branch rules and CI must be checked on your account. Use npm test, npm run build, node tests/browser.mjs and node tests/changes-browser.mjs to repeat the checks with Playwright Chromium. The latter needs free ports 4000 and 4818.
