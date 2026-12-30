# v0.15.0 verification guide

## Reproduce the automated checks

Use Node 22.13 or newer in the 22.x line, or Node 24. Run from the devpilot-ai folder.

```powershell
npm ci
npm test
npm ci --prefix tests/quality --ignore-scripts
npm test --prefix tests/quality
npm run build
npx playwright install chromium
node tests/browser.mjs
node tests/changes-browser.mjs
node tests/validation-smoke.mjs
```

The isolated quality fixture uses ESLint 10 on a React example with eight unused named imports and one unused state value. It checks the initial nine errors, matching original and proposed logs, zero errors after correction, the retained setter, equivalent rendered button and both LF and CRLF. The chart dependency is stubbed. Browser fixtures use simulated external services. The smoke test exercises a working and a broken build with simulated Docker transport. CI also requests a live Docker smoke run via `node tests/validation-smoke.mjs --docker`.

## Acceptance on your own machine

1. Check the version at http://localhost:4000/api/v1/meta and run Check-DevPilot.cmd. Open your repository at http://localhost:4000.
2. Under Pull requests, find the saved CSS and JSX proposal. Choose Check changes for trusted code. If it changed, review a new proposal against the updated source.
3. Review any local corrections. A property such as response.data.analytics can remain even if the React state value is unused. A real chart reference must remain. Confirm the displayed edits and trust only known project scripts.
4. After Apply fix & re-run, check that the original report stays in history. In Technical details, look for Now passing under lint, successful setup and production build. Review any skipped steps separately. If a check fails, expand its log. A timeout downloading the archive gives no code verdict.
5. Inspect the actual dashboard on mobile and desktop with a working backend. Check charts, subtitle, loading and error states and cancellation on unmount. A green build cannot establish these behaviors. Only then decide whether to publish a draft and review GitHub checks.

The release tests do not access your real GitHub credentials, Gemini quota or API Guard deployment. No production repository is changed by installing DevPilot.
