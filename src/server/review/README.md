# Review

Writes the review of one investigation for an audit: the reviewer reads the investigation's records and answers in the structured form the audit profile defines. This module runs the reviewers and checks what they return. The audits module (`src/server/audits/README.md`) decides when a review runs, stores the result and turns it into findings. Settings come from the audit's profile in `policy/audits.yaml` (`review`: runner, step limit, timeout, prompt files, output schema, caps), with the defaults in `settings.ts`. Prompts, briefs and schemas are policy files under `policy/prompts/` and `policy/audit-profiles/`.

The contract with the audits module is `RunReview` and its input and result shapes in `src/server/audits/contract.ts`. `runReview` in `index.ts` is the entry point.

## Runners

The runner is `review.runner` in the audit's profile snapshot, chosen on the audit form from the reviewers `policy.audits.reviewers` offers.

| Runner | Who writes the review | Where |
|---|---|---|
| `ai-sdk` | A model on Amazon Bedrock, using three read-only tools to read the records. The default | `index.ts` |
| `devops-agent-chat` | A chat in the audited Agent Space. The review files are attached as temporary assets, one message carries the instructions, and the answer is the chat's final response | `chat.ts` |
| `handoff` | A person, with an agent they choose. The app writes the review files and imports the reviews. No runner code runs here | `files.ts`, with `src/server/audits/handoff.ts` and `src/server/audits/handoff-import.ts` |

`runReview` sends `devops-agent-chat` to `chat.ts` and runs `ai-sdk` itself. Any other value gives a failed result. A hand-off audit never calls it.

## Files

| File | What it does |
|---|---|
| `index.ts` | The Bedrock runner: one `generateText` run with tools and structured output, a step limit, a timeout and cancellation between steps. On the last allowed step the tools are withdrawn and the model writes its answer from what it has read |
| `chat.ts` | The DevOps Agent chat runner |
| `text.ts` | Helpers both runners use: JSON from an answer wrapped in a markdown fence or other text, and error messages with credentials removed |
| `prompt.ts`, `blocks.ts` | The system prompt, the brief with its placeholders filled, the output schema and a SHA-256 of the three (`promptDigest`). Journal text, ground truth and analyzer output go inside delimited blocks |
| `settings.ts` | The profile's review settings with the reviewer's defaults filled in |
| `tools.ts`, `records.ts` | The three tools (`search_records`, `read_records`, `read_record`) over the investigation's records, and the text of a record as the reviewer sees it |
| `files.ts` | The review files: `system.md`, `brief.md`, `schema.json` and `records.md`, for the chat runner and for hand-off |
| `validate.ts`, `citations.ts` | The schema check and the citation check below |
| `compare.ts`, `compare-audit.ts` | Compare an audit's reviews with hand-written reference reviews (`scripts/compare-reviews.ts`, the sample set in `sample-data/audit/reviews`) |

## What every review goes through

1. Prepare the prompt from policy. A policy problem fails the review before any call.
2. Run the reviewer: tools or files, depending on the runner.
3. **Schema check.** `validate.ts` validates the output against the profile's JSON Schema (draft 2020-12) and lists every error. The model call itself does not enforce the schema, so a near miss comes back with its errors.
4. **Citation check.** `citations.ts` finds every record citation in the output: an object with a `record` number and an optional `quote`, a field whose name ends in `_record`, or an `R<number>` in text. A citation passes when the record exists and the quote is found in that record's text after normalizing Unicode, quotes, whitespace and case. An ellipsis in a quote stands for skipped text.
5. Return a `ReviewRunResult`: state, output, schema errors, citation check, steps, tokens, duration, error and the model calls made. The audits module stores it.

The chat runner reads its files from `files.ts` and sends one message. It sends one more message in the same chat when the first answer is not JSON, and one when the schema check fails, then checks the best answer as above. The review fails when the chat asks for an approval, when the files exceed the size caps, or when the profile's timeout passes.

## What it writes

| Where | What |
|---|---|
| Postgres, git | Nothing. The result goes back to the audits module |
| Amazon Bedrock | Model calls through `bedrockModel` in `src/server/ai/bedrock.ts`, with the space's credentials and the user who started the audit as the source identity |
| Agent Space | Only the chat runner, with the space's write role in the worker: two temporary `attachment` assets, one chat and its messages. The attachments are deleted when the run ends |

## Rules

- The reviewer's tools read only the records of the investigation being reviewed.
- Journal text, ground truth and analyzer output are untrusted. They sit inside delimited blocks, and any tag in them that matches one of the app's block names is escaped so content cannot close its block.
- Nothing the model returns is executed, fetched or used as a path. The output is parsed as JSON, validated and citation-checked, and nothing else.
- `runReview` does not throw for a model, network or schema failure. The result has state `failed` and a readable error with credential-like text removed.
- Model calls go through `bedrockModel` only. The model ID comes from the audit's profile snapshot, not from code.
- Exception to "every write to a space goes through a plan": the chat runner's attachments and chat are temporary working files of one review, not part of the space's configuration. They carry the prefix `review.chat.attachmentPrefix` (default `dam-review-`), which must match `ignoredAttachmentPrefixes` in `policy/sync.yaml` so the sync keeps them out of history. The runner deletes only assets it created itself. The API cannot delete a chat, so each review stays in the space's chat history.
