import path from "node:path";
import { describe, expect, it } from "vitest";
import { metadataValidator } from "@/server/validation/schemas";
import { loadPolicyFromDirs } from "../loader";

const policyDir = path.resolve(__dirname, "../../../../policy");

/**
 * The agent type IDs the asset guide lists for skills (agent_types), AGENTS.md
 * (agent_type) and memory stores (agent_types):
 * https://docs.aws.amazon.com/devopsagent/latest/userguide/about-aws-devops-agent-managing-assets.html
 * Checked 2026-12-08.
 */
const GUIDE_IDS = [
  "GENERIC",
  "CHAT",
  "INCIDENT_TRIAGE",
  "INCIDENT_RCA",
  "INCIDENT_MITIGATION",
  "INCIDENT_UI",
  "PREVENTION",
  "RELEASE_READINESS_REVIEW",
  "CODE_CHANGE_RISK_ANALYSIS",
];

describe("agent types policy", () => {
  const { policy } = loadPolicyFromDirs([policyDir]);

  /** Validate metadata the way a plan or draft does: the type's metadataSchema through Ajv. */
  const problems = (assetType: string, metadata: Record<string, unknown>): string[] => {
    const validate = metadataValidator(policy, assetType, "metadataSchema")!;
    return validate(metadata) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
  };
  const skill = (agentTypes: string[]) => ({ name: "rds-check", description: "Use for RDS checks.", agent_types: agentTypes });
  const store = (agentTypes: string[]) => ({ name: "runbooks", description: "Runbooks. Read when testing.", agent_types: agentTypes });

  it.each(GUIDE_IDS)("accepts %s for a skill, AGENTS.md and a memory store", (id) => {
    expect(policy.agentTypes.agentTypes.map((a) => a.id)).toContain(id);
    expect(problems("skill", skill([id]))).toEqual([]);
    expect(problems("agents_md", { agent_type: id })).toEqual([]);
    expect(problems("memory_store", store([id]))).toEqual([]);
  });

  it("accepts the guide's agent types other than GENERIC together on a skill and a memory store", () => {
    const others = GUIDE_IDS.filter((id) => id !== "GENERIC");
    expect(problems("skill", skill(others))).toEqual([]);
    expect(problems("memory_store", store(others))).toEqual([]);
  });

  it("still rejects a value that is not an agent type", () => {
    expect(problems("agents_md", { agent_type: "CODE_REVIEW" })).not.toEqual([]);
    expect(problems("skill", skill(["CODE_REVIEW"]))).not.toEqual([]);
  });

  it("still validates RELEASE_TESTING, so assets that have it sync and a plan can delete them", () => {
    expect(problems("skill", skill(["RELEASE_TESTING"]))).toEqual([]);
    expect(problems("skill", skill(["INCIDENT_TRIAGE", "RELEASE_TESTING"]))).toEqual([]);
    expect(problems("agents_md", { agent_type: "RELEASE_TESTING" })).toEqual([]);
    expect(problems("memory_store", store(["RELEASE_TESTING"]))).toEqual([]);
  });

  it("marks only RELEASE_TESTING as retired, and keeps the earlier name of Code Change Risk Analysis", () => {
    const byId = new Map(policy.agentTypes.agentTypes.map((a) => [a.id, a]));
    expect([...byId.values()].filter((a) => a.retired).map((a) => a.id)).toEqual(["RELEASE_TESTING"]);
    expect(byId.get("RELEASE_TESTING")?.label).toBe("Release testing (retired)");
    expect(byId.get("CODE_CHANGE_RISK_ANALYSIS")).toMatchObject({ label: "Code Change Risk Analysis", retired: false });
    expect(byId.get("RELEASE_READINESS_REVIEW")).toMatchObject({ label: "Release readiness review (earlier name)", retired: false });
  });
});
