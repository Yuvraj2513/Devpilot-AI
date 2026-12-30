# Semantic search in v0.4.0

Keep the existing project folder, Compose project name, Docker volumes and .env. Back up local edits before merging the new source. With AI_MODE=gemini run `docker compose up -d --build`. Refresh localhost:4000. Existing imports keep their Git snapshot.

Under Repository assistant choose Enable semantic search. Check the selected Google project is on the free tier without billing. Confirm only if all eligible source may be sent to Google. Free-tier inputs can be used for product improvement. Secret detection is heuristic. Rebuilds consume quota again. Limit is four attempts per user per 24 hours.

POST /api/v1/repositories/:id/semantic with consent true in JSON uses normal auth and CSRF headers. A worker reads one owned snapshot, skips likely secret files, and sends batches of up to eight chunks to gemini-embedding-2. Maximum 160 excerpts and 7000 UTF-8 bytes each. Qdrant collection devpilot_gemini2_768_v1 contains 768-dimensional vectors, owner, repository, commit and source offsets. Original text stays in MongoDB and selected text is shared with Gemini for answers. No local model download.

A new question embeds the query and retrieves eight candidates filtered by owner, repository and commit. Reciprocal rank fusion combines these with keyword matches and selects up to six passages. The server checks referenced IDs. A valid ID alone does not establish that the explanation is accurate.

Verify on API Guard by asking how often the screen updates and where the entries appear. Check the Hybrid badge, click the citations and compare both the interval and rendered table to source. Earlier messages retain their original retrieval mode. This upgrade indexes the stored snapshot, without fetching newer GitHub commits.

Failed indexing returns to keyword search. Rebuild after checking the error and remaining free quota. Partial vectors are cleared before retry or on repository removal. A failed live query surfaces an error. Docker, Qdrant and Gemini embedding calls need live verification. Tests use simulated responses and validate the protocol and source scoping, not semantic quality.
