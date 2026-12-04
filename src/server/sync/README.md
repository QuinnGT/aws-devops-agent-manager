# Sync

Reads an Agent Space and keeps two copies of what it finds: the live index in Postgres (`asset_index`, `asset_changes`, `sync_state`) and the full version history as commits in the space's history repository. Every other module that shows history, drift or releases reads these copies. Rules live in `policy/sync.yaml` (section `src/server/policy/sections/sync.ts`). The space settings `syncIntervalMinutes` and `storeCommitPolicies` override two of its values.

The sync only reads the Agent Space (the space's read role). It never writes to it. Writes to a space are in `src/server/plans/README.md`.

## Files

| File | What it does |
|---|---|
| `contract.ts` | The queue name, the job input and `requestSync(spaceId, actor)`, which other modules call to enqueue a sync. The caller checks `sync.run` first |
| `engine.ts` | `syncSpace`, one run for one space under the space lock, and `recordAppliedVersions`, which the plan apply calls |
| `reader.ts` | Read-only access to one space: list assets, get an asset, list versions and files, read a version's files (a zip for assets with many files) |
| `changes.ts`, `content.ts`, `writer.ts` | Pure logic: which versions are new, the store commit policy and the order of commits; hashes, canonical JSON and `asset.json`; the file changes of one commit |
| `author.ts` | The git author of a commit, from the attribution of the change |
| `state.ts`, `queries.ts`, `last-good.ts` | Postgres access for the engine, read helpers for the pages (asset list, history, sync status), and the time of the last sync that recorded everything |
| `lock.ts`, `schedule.ts`, `jobs.ts` | The per-space lock, which spaces are due, and the three jobs |

## Modes

| Mode | When | What it lists |
|---|---|---|
| baseline | The space has no completed sync yet | Every asset, with its full version history |
| incremental | The normal run | Assets updated since the cursor, minus `cursorOverlapSeconds`, plus assets whose latest version is not in git yet |
| reconcile | The daily job (`reconcileCron`), the sync that runs first when a release of HEAD, a revision from the live space or a live verification starts, or any sync when the last reconcile is older than `reconcile.maxAgeHours` | Every asset, so it also finds deleted assets and commits their deletion |

An incremental listing cannot see a deletion, so deletions are recorded only by a reconcile. A reconcile stops with an error when more than `reconcile.maxDeleteFraction` of the known assets look deleted at once (and at least `guardMinAssets` are known), because that usually means the read access broke.

## Flow of one run

1. Take the space's lock and mark the sync running in `sync_state`. If another sync or an apply holds the lock past `lockWaitSeconds`, the run ends as `skipped`.
2. List the assets for the mode, leave out temporary review attachments (`ignoredAttachmentPrefixes`), and update the live index.
3. For each changed asset, list its versions and keep the ones not in git yet. A memory store's commit policy (`every-version`, `daily` or `ignore`) decides which versions count. Under `daily`, only the last version of each UTC day is committed, once that day is over.
4. Work through the changes oldest first, in batches. For each batch, read the files of each version and attribute the change from the space's CloudTrail write events (`src/server/attribution`). An event whose `clientToken` belongs to a plan item of this app is labeled as the app and linked to its plan. A failed attribution labels the changes unknown and does not fail the sync.
5. Commit each version, then record it: one row in `asset_changes` and the asset's git fields in `asset_index`, in one transaction. A run that stopped between the two finds the content already in git and records it.
6. In a reconcile, commit deletions, memories before their stores. Commit `space.json` when it changed.
7. Push when the repository allows it, move the cursor and record the result. A push error is reported but the commits stay. A cancelled run keeps the old cursor, so the next run continues.

## Versions written by a plan apply

`recordAppliedVersions` is the apply job's way into git. For each written asset it commits every version after the live version the apply started from, attributed to the app with the user who applied the plan as author, the `Plan-Id` trailer, the plan title and approver in the message, and the change reason as a git note. Versions from before the apply are committed first with the usual attribution. Deleted assets are committed as deletions. It runs inside the lock the apply already holds.

## Jobs

| Job | What it does |
|---|---|
| `sync.space` | One sync of one space. Requests are deduplicated per space in the queue; the space lock is what keeps two runs apart |
| `sync.reconcile` | The reconcile on `reconcileCron`, for every space with a history repository, or for the space in its input |
| `sync.tick` | Every minute (`tickCron`): queue `sync.space` for each space whose interval has passed |

Listed in `jobs.ts` and registered in `src/worker/handlers.ts`. Releases, revisions and release verification call `syncSpace` from their own jobs when they need current data.

## What it writes

| Where | What |
|---|---|
| Postgres | `asset_index` (live state, git path, last commit), `asset_changes` (one row per recorded change, with source and principal), `sync_state` (status, cursor, last results) |
| Git | One commit per recorded version or deletion, with trailers (asset ID, type, service version, source, principal, plan ID), author from the attribution and committer from the policy, plus the push. Paths come from `src/server/history/layout.ts` |

## Rules

- Only the worker writes these tables and the repository. `HistoryRepo` refuses writes elsewhere.
- One sync, reconcile or apply per space at a time, enforced by a Postgres advisory lock, not by the job queue.
- The cursor moves only after the run's changes are committed and recorded.
- Deletions are committed only by a reconcile, and not past the delete guard.
- A change is committed once. The apply records its own versions, and the sync skips versions already in `asset_changes`.
- Review attachments (`dam-review-` files from the DevOps Agent chat runner) never reach git. Keep `ignoredAttachmentPrefixes` in step with the review profile's `attachmentPrefix`.
