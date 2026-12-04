import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db/client";
import { agentSpaces, auditEvents, planItems, plans, revisions } from "@/server/db/schema";
import { truncateAll } from "../../../test/helpers/db";
import { type RequestRelease, tagReleaseAfterApply } from "./release";

const alex = { email: "alex@example.com" };
let spaceId: string;
let counter = 0;

type Item = { change: "content" | "none"; progress: "done" | "skipped"; conflict?: { kind: "moved"; message: string } };

/** A revision with an applied plan, as the apply job leaves it. */
async function appliedRevision(resultCommit: string | null, items: Item[]): Promise<{ revisionId: string; planId: string }> {
  const name = `v${++counter}`;
  const [rev] = await db()
    .insert(revisions)
    .values({ spaceId, name, nameKey: name, branch: `revision/rel-space/${name}`, packageDir: `packages/rel-space/${name}`, packageName: name, layout: "default", baseKind: "live", baseRef: "HEAD", base: { kind: "live", label: "live" }, state: "open", createdBy: alex.email })
    .returning();
  const [plan] = await db()
    .insert(plans)
    .values({ spaceId, title: `Apply revision ${name}`, origin: { kind: "revision", revisionId: rev!.id, name }, originKind: "revision", state: "applied", createdBy: alex.email, applyStartedBy: alex.email, resultCommit })
    .returning();
  await db()
    .insert(planItems)
    .values(items.map((i, n) => ({ planId: plan!.id, position: n, kind: "upsert" as const, assetType: "agents_md", assetKey: `K${n}`, name: `Item ${n}`, ...i })));
  await db().update(revisions).set({ planId: plan!.id }).where(eq(revisions.id, rev!.id));
  return { revisionId: rev!.id, planId: plan!.id };
}

function releaseRequester() {
  return vi.fn<RequestRelease>(async () => ({ runId: crypto.randomUUID(), releaseId: crypto.randomUUID() }));
}

async function row(revisionId: string) {
  const [r] = await db().select().from(revisions).where(eq(revisions.id, revisionId));
  return r!;
}

beforeAll(async () => {
  await truncateAll();
  const [space] = await db().insert(agentSpaces).values({ alias: "rel-space", region: "us-west-2", accountId: "111122223333", agentSpaceId: "space-rel" }).returning();
  spaceId = space!.id;
});

describe("tagReleaseAfterApply", () => {
  it("requests a release on the apply's commit when every change was written", async () => {
    const { revisionId, planId } = await appliedRevision("a".repeat(40), [
      { change: "content", progress: "done" },
      // An item with nothing to change is only "unchanged", not a skipped change.
      { change: "none", progress: "skipped" },
    ]);
    const request = releaseRequester();
    const result = await tagReleaseAfterApply({ planId, actor: alex }, { requestRelease: request });
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]![0]).toMatchObject({ spaceId, name: "v1", commit: "a".repeat(40), planId });
    expect(result).toMatchObject({ error: null });
    expect(await row(revisionId)).toMatchObject({ state: "applied", releaseName: "v1", releaseError: null });
  });

  it("requests no release when the apply recorded no commit", async () => {
    const { revisionId, planId } = await appliedRevision(null, [{ change: "content", progress: "skipped", conflict: { kind: "moved", message: "Live moved after the check." } }]);
    const request = releaseRequester();
    const result = await tagReleaseAfterApply({ planId, actor: alex }, { requestRelease: request });
    expect(request).not.toHaveBeenCalled();
    expect(result).toMatchObject({ releaseId: null, runId: null });
    const r = await row(revisionId);
    expect(r).toMatchObject({ state: "applied", releaseId: null, releaseRunId: null });
    expect(r.releaseError).toMatch(/^No release was tagged: the apply recorded no commit/);
  });

  it("requests no release when some items with changes were skipped", async () => {
    const { revisionId, planId } = await appliedRevision("b".repeat(40), [
      { change: "content", progress: "done" },
      { change: "content", progress: "skipped", conflict: { kind: "moved", message: "Live moved after the check." } },
    ]);
    const request = releaseRequester();
    await tagReleaseAfterApply({ planId, actor: alex }, { requestRelease: request });
    expect(request).not.toHaveBeenCalled();
    expect((await row(revisionId)).releaseError).toBe("No release was tagged: the apply skipped 1 item, so a release would not hold all of this revision's changes.");
    const audits = await db().select({ result: auditEvents.result }).from(auditEvents).where(eq(auditEvents.targetId, revisionId));
    expect(audits).toEqual([{ result: "error" }]);
  });
});
