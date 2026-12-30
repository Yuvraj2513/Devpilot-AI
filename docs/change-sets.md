# Change sets

## Prepare and inspect

Open a ready GitHub repository in Gemini mode. Choose **Changes**. Select 2–4 existing JavaScript, TypeScript, JSX, TSX, MJS, CJS or CSS files totaling at most 64,000 bytes. Restricted paths such as dot folders, generated output and declaration files are unavailable. Choose a small, specific task.

Example for a React dashboard

> In App.jsx, add a class to the dashboard title. In App.css, use that class to improve title spacing on small screens. Keep the content and network behavior unchanged.

The normal Gemini switch is per browser, user and snapshot. The second checkbox grants one-time permission to send the full selected files and instruction to Gemini. Only share authorized, non-sensitive material. Google may use free-tier inputs for product improvement. Credential detection is heuristic. No full-repository indexing is required.

**Prepare change set** uses one Gemini generation request and saves one proposal in **Pull requests**. It does not modify GitHub or your clone. A model response must include exactly one contiguous edit for each chosen file. Each edit can replace up to 120 original lines with up to 180 lines and 12,000 characters. A malformed response, syntax error or unsupported edit rejects the whole set. Narrow the instruction if that happens. The TypeScript and PostCSS parsers check syntax only. They cannot verify behavior, types, CSS property support or interactions between files.

## Test without publishing

Read the diff for each file. Uncheck any unwanted files and verify the remaining changes still work together. Choose **Download patch**. In a clean, trusted clone at the same commit, inspect the patch and run the following commands in PowerShell. Replace the path with the downloaded filename.

```powershell
git status --short
git rev-parse HEAD
git apply --check "C:\path\to\devpilot-change.patch"
```

If the working tree is clean, the revision matches, the patch has been reviewed and the check succeeds, create a separate test branch and apply it.

```powershell
git switch -c review/devpilot-change
git apply "C:\path\to\devpilot-change.patch"
git diff --check
git diff
```

Run the project's normal checks in a trusted environment. Never run scripts from an untrusted repository. The local companion still handles single-file edits. Patch export does not push local edits to GitHub.

## Publish when ready

1. Connect the intended public repository in **Pull requests**. Search history by file, short commit or PR number. Use **Check changes** only if you trust the selected code to run npm scripts in Docker. Each selected file must match the snapshot and GitHub branch.
2. Recheck the selection. Changing it clears approval. If the selection changes, check it again. The server repeats the file checks on publication.
3. Follow the [project checks guide](validation.md) to test the selected edits together. Review any skipped steps and inspect the actual UI.
4. Only after review, select **Prepare draft PR** and confirm with **Create draft PR**. DevPilot creates a public branch with one commit for the selected files. CI may run. You manage merges on GitHub.
5. A prepared commit locks the selected set. If a request times out, inspect GitHub and retry the same record. **Refresh PR status** reads the current state. A revert is another draft PR for the original published selection. It requires all affected files to still match.

## Limits

Single-file and multi-file proposals share CHANGE_DAILY_LIMIT (default 10). Chat uses CHAT_DAILY_LIMIT (default 20). Both are per-user fixed windows that start with the first counted request. Attempts that reach the limiter count even when a provider fails. Provider quotas are separate. Existing settings and counters survive a normal Docker upgrade with the same project directory and volumes. To change either limit, use a whole number between 1 and 10000 in .env and recreate the API with `docker compose up -d --no-deps api`.
