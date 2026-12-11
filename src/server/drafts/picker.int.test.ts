import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DevOpsAgentClient } from "@aws-sdk/client-devops-agent";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Attribution, attributeChanges, attributionKey } from "@/server/attribution";
import { permissionsForRole } from "@/server/auth/roles";
import { db } from "@/server/db/client";
import { agentSpaces, historyRepos } from "@/server/db/schema";
import { resetEnvForTests } from "@/server/env";
import { fakeReader } from "@/server/plans/test-support";
import type { PlanActor } from "@/server/plans/types";
import { getAppPolicy } from "@/server/policy";
import { syncSpace } from "@/server/sync/engine";
import { type FakeSpace, fixtureSpace, TEST_SPACE_ID } from "@/server/sync/testing/fake-space";
import { truncateAll } from "../../../test/helpers/db";
import { loadDraftEditorPage } from "./loaders";

/**
 * The draft editor offers retired agent types (agent-types.yaml) only when
 * the asset already has one, in live or in the draft.
 */

vi.mock("@/server/jobs/enqueue", () => ({ enqueue: vi.fn(async () => crypto.randomUUID()) }));
vi.mock("@/server/attribution", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/attribution")>();
  return { ...actual, attributeChanges: vi.fn(actual.attributeChanges) };
});

const policy = getAppPolicy().policy;
const AGENTS_MD = "ki-8578b1bb-b5ff-41d8-9368-4f106b846352";
const VERITY_SKILL = "ki-aa94f065-d420-4979-932c-41327da12ee3";
const editor: PlanActor = { email: "editor@example.com", name: "Eda Editor", permissions: permissionsForRole(policy, "editor") };

let dataDir: string;
let fake: FakeSpace;
let client: DevOpsAgentClient;
let spaceId: string;
const reader = () => fakeReader(fake, policy).reader;
const offered = async (assetId: string) => (await loadDraftEditorPage(spaceId, assetId, editor, { reader: reader() }))!.policy.agentTypes;

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "dam-picker-int-"));
  process.env.DAM_PROCESS = "worker";
  process.env.DAM_DATA_DIR = dataDir;
  resetEnvForTests();
  await truncateAll();
  fake = await fixtureSpace();
  fake.install();
  client = fakeReader(fake, policy).client;
  const [r] = await db().insert(historyRepos).values({ name: "picker-history" }).returning();
  const [s] = await db()
    .insert(agentSpaces)
    .values({ alias: "test-space", displayName: "Customer Demo Space", region: "us-west-2", accountId: "111122223333", agentSpaceId: TEST_SPACE_ID, historyRepoId: r!.id })
    .returning();
  spaceId = s!.id;
  vi.mocked(attributeChanges).mockImplementation(async (changes) => {
    const out = new Map<string, Attribution>();
    for (const c of changes) out.set(attributionKey(c), { source: "console", label: "Operator Web App", principal: "alex", cloudTrailEventId: null, planId: null, matchedBy: "exact" });
    return out;
  });
  await syncSpace(spaceId, { actor: { email: "system:test" }, client, now: () => new Date("2026-11-11T12:00:00.000Z") });
}, 300_000);

afterAll(async () => {
  fake.restore();
  await rm(dataDir, { recursive: true, force: true });
});

describe("agent types in the draft editor", () => {
  it("leaves the retired type out when the asset does not have it", async () => {
    for (const assetId of [AGENTS_MD, VERITY_SKILL]) {
      const ids = (await offered(assetId)).map((a) => a.id);
      expect(ids, assetId).not.toContain("RELEASE_TESTING");
      expect(ids, assetId).toEqual(expect.arrayContaining(["GENERIC", "INCIDENT_TRIAGE", "CODE_CHANGE_RISK_ANALYSIS", "RELEASE_READINESS_REVIEW"]));
    }
  });

  it("keeps the retired type on a skill whose live version still has it, labelled retired", async () => {
    fake.updateInPlace(VERITY_SKILL, { agent_types: ["INCIDENT_TRIAGE", "RELEASE_TESTING"] }, "2026-11-12T00:00:00.000Z");
    const types = await offered(VERITY_SKILL);
    expect(types.find((a) => a.id === "RELEASE_TESTING")).toEqual({ id: "RELEASE_TESTING", label: "Release testing (retired)" });
    expect(types.map((a) => a.id)).toEqual(policy.agentTypes.agentTypes.map((a) => a.id));
  });

  it("keeps the retired type on an instruction file for that agent type", async () => {
    fake.updateInPlace(AGENTS_MD, { agent_type: "RELEASE_TESTING" }, "2026-11-12T00:00:00.000Z");
    expect((await offered(AGENTS_MD)).map((a) => a.id)).toContain("RELEASE_TESTING");
  });
});
