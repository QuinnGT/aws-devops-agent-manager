# Audits

An audit reviews a chosen set of investigations (journals already in the journal cache) against a profile. The app runs the profile's analyzers, a reviewer writes a structured review of each investigation, the review becomes findings, and people accept, reject or edit them. The `audit-reports` module then builds the report and saves the audit's record in the history repository. Profiles, limits and reviewer options live in `policy/audits.yaml` (section `src/server/policy/sections/audits.ts`). Each profile's brief and output schema are in `policy/audit-profiles/<profile>/`, and the shared prompts in `policy/prompts/`.

Who writes a review is in `src/server/review/` (see its README). This module owns the lifecycle, the job pipeline, the storing of reviews and the finding decisions.

## Files

| Files | What they do |
|---|---|
| `service.ts`, `actions.ts`, `states.ts`, `errors.ts` | The lifecycle: create a draft, rename it, add or remove investigations, choose the reviewer and models, start, cancel, delete, rerun an item. `actions.ts` is the pure table of buttons, `states.ts` the pure state rules. A refused request is an `AuditRequestError` with a plain message |
| `selection.ts`, `evidence.ts`, `evidence-match.ts`, `readiness.ts` | Choosing investigations from the journal cache (task IDs, incident IDs or a time range, with an optional cohort), uploading ground-truth documents and matching them to incidents, and whether an item is ready to run |
| `profiles.ts`, `reviewers.ts`, `bedrock-check.ts` | The profile snapshot kept with each audit, the reviewers the policy offers and their options, and the Bedrock reachability check |
| `run.ts`, `jobs.ts`, `review-input.ts`, `store-review.ts` | The two jobs, what a review reads (the item's own journal, analyzer output, ground truth), and storing a finished review with its findings |
| `findings.ts`, `finding-review.ts`, `edits.ts`, `citation-state.ts` | Turning a review's output into findings with the profile's extractors, a person's decisions on them, which fields can be edited, and which citation problems still need a look |
| `handoff.ts`, `handoff-import.ts`, `review-files-http.ts` | The hand-off reviewer: download review files for each investigation, import the reviews written outside the app |
| `linkable.ts`, `fixes.ts`, `next-step.ts`, `revision-stage.ts` | How accepted package fixes reach revisions (`listLinkableFindings`), and what happens next to each kind of finding |
| `loaders.ts`, `ui.ts`, `finding-detail.ts`, `failure.ts`, `store.ts` | Page data for the audit screens, why a review failed in plain words, and the database edge |

## Flow

1. **Draft.** `createAudit` copies the profile into the audit (`profile_snapshot`, with the policy digest), so a later policy edit does not change it. Investigations come from the journal cache, and each can belong to a cohort. While the audit is a draft, people rename it, add or remove investigations, and choose the reviewer and models. Only a draft accepts these changes. Ground-truth documents are stored per space and incident, not per audit.
2. **Start.** An item is ready when its journal is cached and every required ground-truth document is stored. `startAudit` refuses unless all items are ready, or marks the others skipped when `skipIncomplete` is set. Each cohort needs one runnable item. An audit reviewed by a Bedrock model also needs a model and working credentials. The audit becomes `running` and `audits.run` is queued.
3. **Analyze** (`audits.run`). The job runs the profile's analyzers on each unanalyzed item through the analyzers module, stores the journal's SHA-256 on the item, and starts the reviews.
4. **Review** (`audits.review-item`). Each job builds the review input for one item, runs the reviewer, and stores the result: a `reviews` row, the model calls and the findings. A good review makes the item `reviewed`. A failed one makes it `failed`, or leaves the earlier review in place with a note. Each finished job queues the next waiting item. When every item is reviewed, failed or skipped, the audit becomes `reviewing`. A hand-off audit queues no review jobs: a person downloads the review files, runs them with an agent, and imports each review, which is stored by the same code.
5. **Decide.** People with `findings.review` accept, reject, reopen or edit the findings of an item's current review, or accept all proposed findings of an item. A rerun of an item makes a new review. A decision carries over to the new finding at the same kind and position only when the model proposes the same values, and a rerun over decided findings needs an explicit confirmation.
6. **Finalize.** Done by `src/server/audit-reports/`: its worker job commits `audit.json`, `findings.json` and `report.md` to the history repository and marks the audit `finalized`. A failed item does not block it: the record keeps the item's state and reason. The audit is marked only while it is still `reviewing` and no item or finding changed after the files were read; otherwise the save fails and can be run again. A finalized or cancelled audit is read-only. Revisions read accepted, linkable findings through `listLinkableFindings`.

Audit states: `draft`, `running`, `reviewing`, `finalized`, `cancelled`. Item states: `pending`, `analyzing`, `reviewing`, `reviewed`, `failed`, `skipped`. Finding states: `proposed`, `accepted`, `rejected`.

## Jobs

| Job | What it does |
|---|---|
| `audits.run` | Analyzers on every unanalyzed item, then the first reviews. A retry picks up the items not analyzed yet |
| `audits.review-item` | One review of one item, then dispatch of the next. Each audit runs at most its profile's `review.concurrency` reviews at once; `REVIEW_WORKERS` bounds a worker process across audits |

Listed in `jobs.ts` and registered in `src/worker/handlers.ts`. Permissions: `audits.read` for the pages, `audits.run` for the lifecycle, ground truth and review-file import, `findings.review` for decisions, and `journals.export` as well for downloading review files.

## What it writes

| Where | What |
|---|---|
| Postgres | `audits`, `audit_items`, `evidence_docs`, `reviews`, `findings`, `model_calls`, `job_runs` (cancelled with the audit), and the audit log (`audit.create`, `audit.start`, `audit.cancel`, `audit.run.completed`, `finding.accept` and so on). The analyzers module writes `analyzer_runs` |
| Git | Nothing. The record is committed by `audit-reports` |
| AWS | Nothing directly. The reviewers call Amazon Bedrock or a DevOps Agent chat (see the review README) |

## Rules

- Journal text, ground-truth documents and model output are untrusted. A review's output is only parsed as JSON and checked against the profile's schema. Render any of it with `SafeMarkdown`.
- A review reads only its own investigation's journal. `review-input.ts` builds the input for a model review and for review files alike.
- The model ID is never set in code or in the shipped policy. It comes from the audit, the space setting or the profile (`src/server/ai/models.ts`).
- Start, cancel, delete, item edits, rerun and the claim of review slots each check the audit's state in the same transaction or statement that changes it.
- Only findings of an item's current review can change. An earlier review keeps its findings and decisions.
- Every decision records who made it and an audit event.
