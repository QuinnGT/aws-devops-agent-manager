import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DevOpsAgentClient } from "@aws-sdk/client-devops-agent";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type Attribution, attributeChanges, attributionKey } from "@/server/attribution";
import { permissionsForRole } from "@/server/auth/roles";
import { db } from "@/server/db/client";
import { agentSpaces, drafts, historyRepos } from "@/server/db/schema";
import { resetEnvForTests } from "@/server/env";
import { getAppPolicy } from "@/server/policy";
import { createPlan } from "@/server/plans";
import { runPlanCheck } from "@/server/plans/check";
import { checkDepsFor } from "@/server/plans/runtime";
import { dbPlanStore } from "@/server/plans/store";
import { fakeReader } from "@/server/plans/test-support";
import type { PlanActor } from "@/server/plans/types";
import { getSpaceById } from "@/server/spaces/queries";
import { syncSpace } from "@/server/sync/engine";
import { type FakeSpace, fixtureSpace, TEST_SPACE_ID } from "@/server/sync/testing/fake-space";
import { truncateAll } from "../../../test/helpers/db";
import { loadDraftEditorPage } from "./loaders";
import { createDraftFromAsset, createPlanFromDrafts, updateDraft } from "./service";

/**
 * What the draft editor, the asset page rules and the plan check refuse and
 * allow for skills from the Skills Catalog (skill_type MANAGED), assets whose
 * only agent type is retired (release testing) and test profiles.
 */

vi.mock("@/server/jobs/enqueue", () => ({ enqueue: vi.fn(async () => crypto.randomUUID()) }));
vi.mock("@/server/attribution", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/attribution")>();
  return { ...actual, attributeChanges: vi.fn(actual.attributeChanges) };
});

const policy = getAppPolicy().policy;
const id = (n: number) => `ki-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ID = { catalog: id(101), releaseTest: id(102), mixed: id(103), profile: id(104) };
const CATALOG_REASON = "This skill comes from the Skills Catalog, so only its Active switch can change.";
const author: PlanActor = { email: "editor@example.com", name: "Eda Editor", permissions: permissionsForRole(policy, "editor") };

const at = "2026-11-20T00:00:00.000Z";
const version = (metadata: Record<string, unknown>, files: { path: string; text: string }[]) => ({ version: 1, createdAt: at, updatedAt: at, metadata, files });
const skillText = (name: string) => `---\nname: ${name}\ndescription: Use when needed.\n---\n# ${name}\n`;
const skill = (name: string, agentTypes: string[], extra: Record<string, unknown> = {}) => ({ name, description: "Use when needed.", agent_types: agentTypes, status: "ACTIVE", skill_type: "USER", ...extra });

let dataDir: string;
let fake: FakeSpace;
let client: DevOpsAgentClient;
let spaceId: string;
const reader = () => fakeReader(fake, policy).reader;
const codes = (r: { code: string }[]) => r.map((x) => x.code);

async function checked(planId: string, runId: string) {
  const space = (await getSpaceById(spaceId))!;
  return runPlanCheck(planId, { runId }, await checkDepsFor(space, author, client));
}

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "dam-drafts-rules-int-"));
  process.env.DAM_PROCESS = "worker";
  process.env.DAM_DATA_DIR = dataDir;
  resetEnvForTests();
  await truncateAll();
  fake = await fixtureSpace();
  fake.install();
  client = fakeReader(fake, policy).client;
  fake.add({ assetId: ID.catalog, assetType: "skill", versions: [version(skill("aws-cost-review", ["GENERIC"], { skill_type: "MANAGED" }), [{ path: "SKILL.md", text: skillText("aws-cost-review") }])] });
  fake.add({ assetId: ID.releaseTest, assetType: "skill", versions: [version(skill("release-test", ["RELEASE_TESTING"]), [{ path: "SKILL.md", text: skillText("release-test") }])] });
  fake.add({ assetId: ID.mixed, assetType: "skill", versions: [version(skill("release-and-rca", ["RELEASE_TESTING", "INCIDENT_RCA"]), [{ path: "SKILL.md", text: skillText("release-and-rca") }])] });
  fake.add({ assetId: ID.profile, assetType: "test_profile", versions: [version({ name: "api-smoke", test_agent_type: "releaseApiTesting", target_url: "https://example.com" }, [{ path: "profile.md", text: "Smoke test\n" }])] });
  const [r] = await db().insert(historyRepos).values({ name: "drafts-rules-history" }).returning();
  const [s] = await db()
    .insert(agentSpaces)
    .values({ alias: "test-space", displayName: "Customer Demo Space", region: "us-west-2", accountId: "111122223333", agentSpaceId: TEST_SPACE_ID, historyRepoId: r!.id, settings: { deletesEnabled: true } })
    .returning();
  spaceId = s!.id;
  vi.mocked(attributeChanges).mockImplementation(async (changes) => {
    const out = new Map<string, Attribution>();
    for (const c of changes) out.set(attributionKey(c), { source: "console", label: "Operator Web App", principal: "alex", cloudTrailEventId: null, planId: null, matchedBy: "exact" });
    return out;
  });
  await syncSpace(spaceId, { actor: { email: "system:test" }, client, now: () => new Date("2026-11-21T12:00:00.000Z") });
}, 300_000);

// Each test starts without drafts, so "Edit as draft" begins from live.
afterEach(async () => {
  await db().delete(drafts);
});

afterAll(async () => {
  fake.restore();
  await rm(dataDir, { recursive: true, force: true });
});

describe("a skill from the Skills Catalog", () => {
  it("opens as status-only in the draft editor, and a status change saves without errors", async () => {
    const page = await loadDraftEditorPage(spaceId, ID.catalog, author, { reader: reader() });
    expect(page!.fresh).toMatchObject({ rules: { editable: true, statusOnly: true, content: false, metadata: false, status: true, reason: CATALOG_REASON } });
    expect(page!.fresh!.validation.filter((v) => v.level === "error")).toEqual([]);

    const { draftId } = await createDraftFromAsset({ spaceId, assetId: ID.catalog }, author, { reader: reader() });
    const saved = await updateDraft({ spaceId, draftId, metadata: { ...skill("aws-cost-review", ["GENERIC"], { skill_type: "MANAGED" }), status: "INACTIVE" } }, author);
    expect(saved.validation.filter((v) => v.level === "error")).toEqual([]);
  });

  it("refuses a description change and a content change in the saved draft, with the catalog reason", async () => {
    const { draftId } = await createDraftFromAsset({ spaceId, assetId: ID.catalog }, author, { reader: reader() });
    const meta = await updateDraft({ spaceId, draftId, metadata: { ...skill("aws-cost-review", ["GENERIC"], { skill_type: "MANAGED" }), description: "Changed." } }, author);
    // The changed description also no longer matches the SKILL.md frontmatter; that is a separate check.
    expect(meta.validation.filter((v) => v.code.startsWith("managed.")).map((v) => [v.level, v.code, v.message])).toEqual([["error", "managed.metadata", CATALOG_REASON]]);
    const both = await updateDraft({ spaceId, draftId, files: [{ path: "SKILL.md", content: `${skillText("aws-cost-review")}One more line.\n` }] }, author);
    expect(codes(both.validation.filter((v) => v.level === "error"))).toContain("managed.content");
  });
});

describe("a skill whose only agent type is retired", () => {
  it("opens without an error, and refuses an edit, in the draft", async () => {
    const { draftId } = await createDraftFromAsset({ spaceId, assetId: ID.releaseTest }, author, { reader: reader() });
    const page = await loadDraftEditorPage(spaceId, ID.releaseTest, author, { reader: reader() });
    expect(codes(page!.editor!.validation.filter((v) => v.level === "error"))).toEqual([]);
    const saved = await updateDraft({ spaceId, draftId, files: [{ path: "SKILL.md", content: `${skillText("release-test")}One more line.\n` }] }, author);
    expect(codes(saved.validation.filter((v) => v.level === "error"))).toEqual(["edit.retired-agent-type"]);
  });

  it("allows the same edit on a skill that also names another agent type", async () => {
    const { draftId } = await createDraftFromAsset({ spaceId, assetId: ID.mixed }, author, { reader: reader() });
    const saved = await updateDraft({ spaceId, draftId, files: [{ path: "SKILL.md", content: `${skillText("release-and-rca")}One more line.\n` }] }, author);
    expect(saved.validation.filter((v) => v.level === "error")).toEqual([]);
  });
});

describe("test profiles", () => {
  it("open no editor and start no draft", async () => {
    const page = await loadDraftEditorPage(spaceId, ID.profile, author, { reader: reader() });
    expect(page).toMatchObject({ editor: null, fresh: null, policy: { editable: false } });
    await expect(createDraftFromAsset({ spaceId, assetId: ID.profile }, author, { reader: reader() })).rejects.toMatchObject({ status: 409, message: "Test profile assets can't be edited in this app." });
  });
});

describe("the plan check", () => {
  it("refuses what the drafts refused, passes a status change, and still deletes", async () => {
    const edit = (name: string) => [{ path: "SKILL.md", content: `${skillText(name)}One more line.\n` }];
    const catalog = await createDraftFromAsset({ spaceId, assetId: ID.catalog }, author, { reader: reader() });
    await updateDraft({ spaceId, draftId: catalog.draftId, metadata: { ...skill("aws-cost-review", ["GENERIC"], { skill_type: "MANAGED" }), status: "INACTIVE" } }, author);
    const releaseTest = await createDraftFromAsset({ spaceId, assetId: ID.releaseTest }, author, { reader: reader() });
    await updateDraft({ spaceId, draftId: releaseTest.draftId, files: edit("release-test") }, author);
    const mixed = await createDraftFromAsset({ spaceId, assetId: ID.mixed }, author, { reader: reader() });
    await updateDraft({ spaceId, draftId: mixed.draftId, files: edit("release-and-rca") }, author);

    const p = await createPlanFromDrafts({ spaceId, draftIds: [catalog.draftId, releaseTest.draftId, mixed.draftId], title: "Catalog and release testing" }, author);
    await checked(p.planId, p.checkRunId);
    const items = await itemsOf(p.planId);
    expect(items.map((i) => [i.name, i.change, i.validationStatus, codes(i.validation.filter((v) => v.level === "error"))])).toEqual([
      ["aws-cost-review", "status", "passed", []],
      ["release-test", "content", "failed", ["edit.retired-agent-type"]],
      ["release-and-rca", "content", "passed", []],
    ]);

    const del = await createPlan({ spaceId, title: "Delete retired", origin: { kind: "package", importId: "i", fileName: "p.zip" }, items: [], deletes: [{ assetId: ID.releaseTest }, { assetId: ID.profile }, { assetId: ID.catalog }] }, author);
    await checked(del.planId, del.checkRunId);
    expect((await itemsOf(del.planId)).map((i) => [i.change, i.validationStatus])).toEqual([
      ["delete", "passed"],
      ["delete", "passed"],
      ["delete", "passed"],
    ]);
  });
});

async function itemsOf(planId: string) {
  const rows = await dbPlanStore.getItems(planId);
  return rows.map((r) => ({ name: r.name, change: r.change, validationStatus: r.validationStatus, validation: (r.validation ?? []) as { level: string; code: string }[] }));
}
