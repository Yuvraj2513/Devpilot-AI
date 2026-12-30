# DevPilot 0.5.2 follow-up patch

Overlay this archive at the root of v0.5.0 or v0.5.1, where docker-compose.yml is located. Back up any edits first. Preserve .env and Docker volumes. Run `docker compose up -d --build`. Open http://localhost:4000/api/v1/meta and check version 0.5.2 and mode gemini. Refresh the app. Saved messages are preserved.

Use the history checkbox before sending a follow-up. Gemini can receive the four most recent messages, capped at 1000 characters per question and 3500 per reply. Previous failure notices are skipped within this window. Only use non-sensitive data. Pinned excerpts come from the active snapshot. The generated draft stays separate from source evidence.

To recover after repeated attempts, start the question with the exact path and inclusive line range, for example `src/App.jsx:33-72 Explain this polling code and propose a replacement that handles unmount during an active request.` This skips search and sends only that source range plus your question and any enabled history. Limit 100 lines and 8000 characters. Only Gemini mode supports this shortcut. Disable memory to exclude prior messages.

Citations are checked against request-local IDs. No answer is shown as supported when IDs are missing or invalid. The server cannot verify whether every generated claim follows from the cited text. A selected range can omit important context. Tests use simulated Gemini responses.
