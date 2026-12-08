# Plans

Every change to an Agent Space goes through a plan. Drafts, rollbacks, package imports, revisions and retries each build a plan with `createPlan`. The worker checks it against the live space, a second person approves it when the space asks for that, and the apply job writes it and records the result in git. Rules live in `policy/plans.yaml` (section `src/server/policy/sections/plans.ts`). Three space settings change the flow: `approvalRequired`, `changeReasonRequired` and `deletesEnabled` (`src/server/spaces/settings-schema.ts`).

Import from `@/server/plans`: the contract, `createPlan` and the plan-applied hooks. Other modules mock this entry point in their tests.

## Files

| File | What it does |
|---|---|
| `contract.ts`, `index.ts` | The shared shapes (`PlanOrigin`, `CreatePlanInput`, `RollbackTarget`) and `applyPermissionFor`. Do not change an exported shape; add optional fields only |
| `create.ts` | `createPlan`: validate the input against `limits`, insert the plan and its items in one transaction, enqueue the check |
| `check.ts`, `decide.ts` | The check: read each item's live asset, decide the change, diffs, conflicts, validation and write steps. `decide.ts` is the pure per-item decision |
| `write-plan.ts`, `resolve.ts`, `content.ts` | Pure helpers: which API calls an item needs, apply order and name-to-ID references, and the hashes, metadata patches and comparable shapes of desired and live content |
| `apply.ts` | The apply job: write each item, read it back, record the versions in git, settle the plan |
| `client-token.ts`, `attribution.ts` | The `clientToken` of each write call, and the lookup the sync uses to attribute a CloudTrail write to its plan item |
| `service.ts`, `actions.ts`, `action-errors.ts` | What the plan page's Server Actions call: re-check, request approval, approve, reject, edit reason, apply, discard, retry. `actions.ts` is the pure table of buttons by role and state; the services refuse what a hidden button would |
| `jobs.ts`, `runtime.ts`, `store.ts` | The two jobs, the real dependencies they get (clients, policy, live index), and the persistence behind an interface so the jobs can be unit-tested |
| `stuck.ts`, `hooks.ts` | Settling a plan whose apply job is gone, and the hooks that run after a plan is applied |
| `loaders.ts`, `view.ts`, `states.ts`, `types.ts` | Page data for the plan list and the plan review, state badges and labels, shared types |

## Flow

1. **Create.** The caller has already checked `plans.create` for the space. `createPlan` refuses an empty plan, one over `limits.maxItemsPerPlan`, and deletes when the space has `deletesEnabled` off or the asset is not live in `asset_index`. The plan starts in `checking`. Drafts mark themselves planned in the same transaction (`src/server/drafts`).
2. **Check** (`plans.check`, read role). The job finds each item's target (its asset ID, or the live asset with the same identity), reads it, and decides one change: create, content, metadata, status, delete or none. It stores diffs, write steps, validation (per asset and for the whole set against the live index) and conflicts. Per asset it applies the edit rules in `src/server/drafts/rules.ts`, the same ones the asset page and the draft editor use: asset types the app doesn't edit (test profiles), managed memories, skills from the Skills Catalog (only the Active switch can change, from the `statusOnly` rule in asset-types.yaml, judged on the live metadata) and creates or updates whose only agent types are retired (`retired` in agent-types.yaml). Deletes skip these rules. The conflicts are: `moved` (live is newer than the item's base) and `missing` (the asset to update is gone). A conflicted item is skipped by apply. The plan returns to `ready`, `waiting` or `approved` from its approval fields. A check that is no longer the plan's latest does nothing. A re-check can plan against live as it is now (`rebase`), and clears an approval when `approval.recheckClearsApproval` is on.
3. **Approve.** When the space requires approval, the author requests it and someone with `plans.approve` who is not the author approves or rejects with a note. Apply needs `plans.apply`, or `rollbacks.apply` for a rollback.
4. **Apply** (`plans.apply`, write role, started by the user who clicked Apply). Inside the space's sync lock, deletes first commit the asset's current version to git. Then each item runs in `applyOrder` (referenced types first, deletes last): resolve name references to IDs, re-read live, skip the item if live moved after the check, write, read the asset back and compare the content and metadata hashes. A hash mismatch fails the item and leaves the write in the space. Afterwards every item that started writing is recorded in git through the sync module, attributed to the app and the user who applied it, with the plan title, approver and change reason. The plan ends `applied`, or `failed` when an item failed. Drafts of written items become applied and the rest open again.
5. **After apply.** Hooks registered with `onPlanApplied` run in the worker. Revisions use one to tag a release. A failing hook is logged and never fails the job.

A plan whose apply job gave up (pg-boss used its retries, or the job was cancelled) would stay `applying`. `stuck.ts` moves it to `failed` when the plan page or list loads, so "Create a plan for the failed items" and "Discard plan" work. The retry plan has origin `retry` and holds the failed items. If the apply job can't be queued at all, `startApply` puts the plan back in the state it had before Apply.

## Jobs

| Job | What it does |
|---|---|
| `plans.check` | The check above. Input: plan ID and `rebase`. Writes an audit event `plan.check` |
| `plans.apply` | The apply above. A retried job resumes: finished items are not written again, and an item that started writing sends the same stored request with the same `clientToken` |

Both are listed in `jobs.ts` and registered in `src/worker/handlers.ts`.

## What it writes

| Where | What |
|---|---|
| Postgres | `plans`, `plan_items` (check result, write progress, verification), `apply_runs` (result of each apply), `drafts` (status), `asset_reasons` (change reasons), and the audit log (`plan.create`, `plan.check`, `plan.approve`, `plan.apply.start`, `plan.apply.finish`, `plan.apply.fail`, and so on) |
| Git | Through the sync module (`recordAppliedVersions`): one commit per written version, with a `Plan-Id` trailer, and a git note holding the change reason |
| Agent Space | `CreateAsset`, `UpdateAsset`, `CreateAssetFile`, `UpdateAssetFile`, `DeleteAssetFile` and `DeleteAsset`, only from `apply.ts` |

## Rules

- Writes to an Agent Space go through a plan, and only the apply job sends them, in the worker, with the write role (`devOpsAgentClient(space, "write", actor)` refuses write mode outside the worker). One documented exception: the Ops Agent chat review runner creates and deletes its own temporary attachments (`src/server/review/README.md`).
- The database records an item's write state (`writeStartedAt`, the exact metadata sent) before the first AWS write of that item, so a retry sends the same request.
- Every write call carries a `clientToken` made from the plan item ID and the step number. The sync reads it from CloudTrail to attribute the change to this app.
- Apply holds the space's sync lock for its whole run, so a sync cannot commit the app's versions as someone else's.
- Before an item's first write, apply re-reads live. An update or delete is skipped when live moved or the asset is gone, and a create is skipped when an asset with that name now exists.
- Each write is read back and checked. A change is never reported done on the strength of the API response alone.
- Deletes need `deletesEnabled` on the space, and the asset's current version is in git before the delete runs.
- The plan author cannot approve their own plan.
