# Page: Revision detail and editor, two options

Overrides `MASTER.md` for `/spaces/[alias]/revisions/[revisionId]`. Data from `src/server/revisions/`. The rules cover a revision's branch, findings links, changelog, build and validation on every save, and the plan or package zip.

Two layouts were designed, and both are specified here. Screens (example data):

| Option | Layout |
|---|---|
| 1. Editor | File tree on the left, editor in the middle, build and findings on the right (light, dark and 768 px), plus the save dialog (light and dark) |
| 2. Change list | Each save is a row, and editing opens a sheet (light, dark and 768 px), plus the edit sheet (light and dark) |

The two options show the same revision at different moments: option 1 after save 4, whose build failed (so "Create plan" is disabled with its reason); option 2 after save 5, which fixed it.

**Decision: option 1, the editor layout, with a "Saves" tab that holds option 2's change list** (also recorded in MASTER "Page index"). The edit sheet is not built. Package files are long markdown (an instruction file can run past 150 lines), build errors name a file and a rule, and most saves touch two or three files. That work wants the full-width editor next to the file tree and the build result, which a sheet over the change list can't give. Option 2's strength is traceability: each change, its findings and its build in one list. That fits as the Saves tab in option 1.

## What both options share

**Top bar:** breadcrumb "Revisions › <revision name>"; `SyncStatus`.

**Header** (the asset page header pattern):
- Icon box with GitBranch, `h1` the name, the state `StatusBadge` (`revisions.md` states).
- Meta: "Based on release <name>" (or "Based on the live space, <Time>") · "Branch <branch in mono>" · "<N> saves" · "<N> linked findings" (option 1) or the authors (option 2) · "Findings from <audit>; <audit>" when the revision's findings (to address or linked) come from audits, each audit name a link to that audit (semicolons, because audit names can hold commas).
- Actions on the right:

  | Action | Permission | Does |
  |---|---|---|
  | "Export package zip" (outline, Download) | `audits.read` | Downloads the package at the branch head as a zip in the revision's layout, for a space this app can't write to (the `package-import.md` export path). While the build fails it still downloads, without the assets the service would refuse (and the assets that need one), with `reference/EXPORT-NOTES.md` saying which and why and listing the errors still in the files (`revisions.yaml` `export`) |
  | "Create plan" (primary, GitPullRequest) | `revisions.build` and `plans.create` | Calls `createPlan` with `origin: { kind: "revision", ... }` through the package import mapping and opens the plan in "checking" |

  Under the actions in muted 12.5 px: "Checks the package against the live space. Nothing is written until the plan is applied." **Disabled reasons** for "Create plan" (`DisabledReason`):
  - "The last build failed with <N> errors. Fix them and save to build again."
  - "Save your changes first." (unsaved edits)
  - "Building after your last save." (build running)
  - "Plan <title> is open. Apply or discard it first." (state Planned, with a link)
  - "No changes against <base>."

**Save:** each save is one commit on the revision branch with a message and at least one linked finding, then a build job. The save dialog (option 1) and the sheet (option 2) collect the same fields:
- Changed files with their "+N −M" counts.
- **Message:** required. Help: "The first line becomes the changelog entry's title."
- **Linked findings** (at least 1): a search `Input` over accepted, linkable findings (`listLinkableFindings`), then a list of results with `Checkbox`, each with the incident ID in bold, the title, and "Kind · audit name · accepted by <name>" (or "Kind · owner label · incident" for a fix). Help: "Only accepted findings can be linked. <N> selected." The list is grouped: "Sent to this revision" first (the findings on the to-address list that are accepted now, **ticked each time the dialog opens**, up to the most one save may link, with a help line when some were left unticked), then "About the files you changed", then "Other accepted findings"; within a group, findings already linked by earlier saves sort first. A finding that is no longer accepted is not listed.
- **Changelog entry** preview: the title, "Files: <paths>", "Evidence: <incident> (R<n>, ...)" built from the linked findings' citations.
- Buttons "Cancel" and "Save and build" (primary, Save). Disabled reasons: "Write a message." / "Link at least one accepted finding."

**Build and validation card:** header badge "Passed", "<N> errors" or "Building" (info, Loader). Rows with `ValidationList`, errors first, each naming the file as a link (opens it in the editor) on its own line, then the message and the code in mono. A success row "<N> skill zips and <N> memory indexes rebuilt, shared sections copied" with "After save <N>, <Time>". The build is the package build and validation in `src/server/packages/` and `src/server/validation/`, so its codes are those modules' codes. While the build fails (and the viewer can export), a last row says what the download leaves out: "Export package zip leaves out <N> assets until the errors are fixed. reference/EXPORT-NOTES.md in the zip says why." (with none left out: "Export package zip keeps every asset, because the service accepts them as they are. reference/EXPORT-NOTES.md in the zip lists the errors."), then each asset's source path in mono with its first reason in muted 12 px (`exportLeftOutText`).

**Generated files** (`reference/CHANGELOG.md`, skill zips, memory indexes, the Agent Space folder index `INDEX.json`) are read only. The tree marks them "Built" with a Lock icon, and opening one shows it with "This file is built from the package. Edit its sources instead." An asset folder's descriptor (`_asset.json`) is the asset's metadata, so it stays editable.

**Line numbers and problems.** The editor shows a line-number gutter (each wrapped line keeps one number). Lines the last build reported are tinted (destructive or warning at 10%) with the number in the matching color and the problem as its title. Above the text, "Problems in this file" lists the build's results for the open file, errors first: icon, "Line <n>" (a link that selects that line and scrolls to it), the message, and for a result with a fix an outline button with its label (Wrench), for example "Put the description value in quotes" or "Rename to roles/payment-gw". The fix changes the editor's copy only (it applies while the lines still read what the build saw, else "The file changed since the last build. Save it to check it again."); the button becomes "Fixed in the editor. Save to check it." until the next build. The Build and validation list shows the same button under a fixable result, and its file link ends with ", line <n>" and opens the file at that line.

**Rename and Delete** (ghost buttons in the editor header, PenLine and Trash2, for an editable text file): Rename opens the New file dialog as "Rename file" with the file's path ("The file moves to the new path when you save. A memory takes its name from its path, so renaming its file renames the memory.", button "Rename"); the old path is deleted and the new one added on save. Delete marks the file: the tree shows "Deleted" (destructive-fg), the editor shows "This file is deleted from the package when you save." with "Restore", and the save dialog lists it as "Deleted". A file added in this tab and deleted just goes.

**Shared sections:** editing a copied section in a target file (for example the handoff section in incident-triage.md) is a build error, `package.shared-section.edited`: "The handoff section differs from shared/handoff.md. Edit the shared file; the build copies it."

## Option 1: editor with file tree and right rail

- **Tabs** (client state, so unsaved text survives a switch): "Edit", "Diff against <base> +N −M", "Changelog", "Saves <N>".
- **Three columns** at 1280 px and up: file tree (232 px), editor (the rest), right rail (300 px).
  - **File tree** card "Package files <N>": folders in the layout's order, open where a file is edited; files with a 28 px row, the current one with `aria-current="page"`. Right-aligned text marks, never color alone: "Deleted" (destructive-fg), "Edited" (info-fg), "Error" (destructive-fg), "Built" (muted). A filter `Input` at the top when the package has more than 40 files. Footer "New file" (adds a file in the chosen folder; the layout decides where each asset type lives).
  - **Editor** card: the path in mono, "Unsaved changes" in warning-fg while dirty, "Save" (primary, opens the save dialog). The size meter for instruction files as in `draft-editor.md`. The `Textarea` editor from `draft-editor.md` (mono 13 px, `wrap="off"`, no spellcheck, inset focus ring). Footer help: "Plain markdown. Saving commits to the revision branch and runs the build."
  - **Right rail:** "To address <N>", then "Build and validation", then "Linked findings <N>" (the two latest, "Show all <N>"). At 768 to 1279 px the To address card spans both rail columns, so long finding titles keep a readable line length.
  - **To address card** (`ToAddressCard`): the findings sent to the revision from an audit that no save has linked yet, in the order they were added. Shown when it has findings, or while the revision still takes them (open or creating); an empty card says "Nothing sent from an audit. Accepted fixes added to this revision from an audit are listed here until a save links them." with a link to Audits. The count in the header is the findings that are accepted now. Each row: the **incident ID in bold** followed by the finding's **full title** as a link to the finding on its audit (`/spaces/<alias>/audits/<auditId>/findings?finding=<findingId>`; the title wraps, nothing is cut off, and a title the audit clipped at about 300 characters is continued from the finding's own text), then in muted 12 px "<Kind> · <Owner label>: <owner in the profile's words>" and the audit name as a link to the audit. At the right, **"Remove"** (ghost, `revisions.build`, open or creating revision only; the accessible name says which finding) takes it off the list after the server action returns, and the page refreshes. Eight rows show at first, then "Show all <N>". A finding reopened or rejected on its audit stays in the list with a warning line ("Reopened on its audit, so it isn't accepted now. It can be linked again once it is accepted." or "Rejected on its audit. It can't be linked unless it is accepted again."), a note above the list says how many, and it is not counted or ticked in the save dialog; a finding that no longer exists reads "A finding that is no longer in this space" and can be removed.
- **Diff tab:** `FileDiffView` per changed file, base against the branch head, with a file `ToggleGroup` or the tree to switch.
- **Changelog tab:** the generated `reference/CHANGELOG.md` rendered through `SafeMarkdown`.
- **Saves tab:** option 2's change list.
- 1024 to 1279 px: tree and editor side by side, the rail below them, two cards across. Below 900 px: the tree becomes a file `Select` above the editor, and the rail stacks.
- Reloading or closing the tab with unsaved edits triggers the browser's `beforeunload` prompt, and a click on a link to another page of the app asks "You have unsaved changes in this revision. Leave the page and lose them?" in the browser's confirm box (`useLeaveGuard`).

## Option 2: change list with an edit sheet

- **Stat tiles:** Changes (count, last time), Files changed (count and "+N −M against <base>"), Linked findings (count, "From <N> audits"), Build (result, "<N> warnings · after change <N>").
- **Two columns** (main plus the 340 px side column):
  - **Changes card:** `h2` "Changes" and "Edit files" (primary, SquarePen, opens the sheet). One row per save, newest first: GitCommitHorizontal, the message in bold, "<N> files · +N −M · <author> · <Time>", the linked findings as chips ("INCIDENT-20101 · Diagnosis", each a link to the finding's incident page), and on the right the build badge and "Diff" (expands the save's diff inline, `aria-expanded`). Footer: "Started from <base> on <Time> by <name>."
  - **Side:** "Build and validation" and "Changelog preview" (the two newest entries, "Show all <N> entries").
- **Edit sheet** (shadcn `Sheet` from the right, 760 px or full width below it): title "Edit files", description "Edit one or more package files, then save them as one change with its linked findings." File `Select` with "New file", the files edited in this change with counts, the editor with its size meter, Message, Linked findings, then "Cancel" and "Save and build". Closing with unsaved edits asks "Discard your edits?" in an `AlertDialog`.

## States

| State | What shows |
|---|---|
| Loading | Header skeleton, then the three columns (option 1) or tiles and list (option 2) as `Skeleton` blocks |
| Just created | The base exported, no saves: Changes or Saves `EmptyState` "No changes yet", body "Edit a file and save it with the findings it addresses.", action "Edit files" or focus on the tree |
| Building | Build card badge "Building"; "Create plan" disabled with "Building after your last save." The page refreshes when the job ends |
| Build failed | As designed in option 1 |
| Planned | Info callout "Plan <title> is open" with its state and a link; editing still allowed, and a save after the plan was made shows a warning: "This save is not in plan <title>. Discard the plan and create a new one to include it." |
| Applied | Success callout "Applied <Time> by plan <title>. Release <name> was tagged." with links; the page is read only |
| Abandoned | Neutral callout "Abandoned <Time> by <name>"; read only, with "Reopen" (`revisions.build`) |
| Branch missing | Destructive callout "The branch <branch> isn't in the history repository." with an Admin next step |
| Read only (Viewer) | Files, diffs, changelog and saves; no Save, New file, Edit files or Create plan. Export stays |

## Permissions

| Action | Permission |
|---|---|
| See the revision, files, diffs, changelog | `audits.read` |
| Edit, save, new file, abandon, reopen, remove a finding from the to-address list | `revisions.build` |
| Create plan | `revisions.build` and `plans.create` (both Editor) |
| Apply the plan | `revisions.apply` (Publisher), on the plan page (`plan-review.md`) |
| Export package zip | `audits.read` |

## Audit log

`revision.save` (commit, files, linked finding IDs, build result), `revision.findings.add` and `revision.findings.remove` (revision, finding IDs), `revision.create-for-findings` (name, branch, finding IDs), `revision.build` (result, error count), `plan.create` (origin `revision`), `revision.export`, `revision.abandon`, `revision.reopen`.

## Data

- `getRevision(spaceId, revisionId)`: name, branch, base, state, saves (commit, message, files with counts, linked finding IDs and short titles, author, time, build result), the package file tree with edited, error and built marks, the latest build results, linked findings, the to-address findings (full title, kind, owner label, audit, links, whether each is accepted now), the audits the findings come from, the changelog preview, the open or applied plan.
- `readRevisionFile(revisionId, path)` and `revisionDiff(revisionId, path?)` against the base.
- Service functions: `saveRevision({ files, message, findingIds }, actor)` (commit, then enqueue the build; it takes the linked findings off the to-address list in the same transaction), `createRevisionPlan`, `exportRevisionZip`, `abandonRevision`, `removeFindingFromRevision({ revisionId, findingId }, actor)`.

## Components

`StatusBadge`, `StatTile`, `Callout`, `DisabledReason`, `EmptyState`, `ValidationList`, `Checkbox`, `Time`, `SafeMarkdown`, `FileDiffView`, `DiffCounts`, `SizeMeterView` and `PathTree` from `src/components/assets/`, shadcn `Tabs`, `Dialog`, `Sheet`, `Select`, `Textarea`, `AlertDialog`.

## Open items

- **Linked findings per save or per file.** The original design says "each change links to one or more accepted findings". This page links per save. Per file would make the changelog finer but the save dialog longer.
- **Citations in the changelog.** The entry's evidence lists record numbers from the findings' citations. A finding with a failed citation: list it with "(check failed)", or leave it out.
