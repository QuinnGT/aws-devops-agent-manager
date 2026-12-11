import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadPolicyFromDirs, PolicyError } from "../loader";

const APP_POLICY = path.resolve(__dirname, "../../../../policy");

function overlay(yaml: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "dam-asset-types-"));
  writeFileSync(path.join(dir, "asset-types.yaml"), yaml);
  return () => loadPolicyFromDirs([APP_POLICY, dir]);
}

describe("asset types policy: statusOnly", () => {
  it("ships the catalog skill rule", () => {
    const { policy } = loadPolicyFromDirs([APP_POLICY]);
    expect(policy.assetTypes.assetTypes.skill!.statusOnly).toMatchObject({ when: { skill_type: ["MANAGED"] } });
  });

  it("is refused on a type without the Active switch, because the switch is the one allowed change", () => {
    expect(overlay("assetTypes:\n  agents_md:\n    statusOnly: { when: { agent_type: [GENERIC] }, reason: Locked. }\n")).toThrow(PolicyError);
  });

  it("needs a key to match and a reason", () => {
    expect(overlay("assetTypes:\n  memory_store:\n    statusOnly: { when: {}, reason: Locked. }\n")).toThrow(PolicyError);
    expect(overlay("assetTypes:\n  memory_store:\n    statusOnly: { when: { a: [b] }, reason: '' }\n")).toThrow(PolicyError);
    expect(overlay("assetTypes:\n  memory_store:\n    statusOnly: { when: { a: [b] }, reason: Locked. }\n")().policy.assetTypes.assetTypes.memory_store!.statusOnly).toEqual({ when: { a: ["b"] }, reason: "Locked." });
  });
});
