import { describe, expect, it } from "vitest";
import { getAppPolicy } from "@/server/policy";
import { loadPolicyFromDirs } from "@/server/policy/loader";
import { editRulesFor, editRulesForAsset, editViolations, isManagedAsset, statusOnlyReason } from "./rules";

const policy = getAppPolicy().policy;
const STORE_ID = "ki-63edd778-1a7a-483f-8b18-479742a15a04";
const names = (type: string, id: string) => (type === "memory_store" && id === STORE_ID ? "chat-tool-use-best-practices" : undefined);

describe("managed assets", () => {
  it("are the stores in managedNames and the memories in them", () => {
    expect(isManagedAsset(policy, { assetType: "memory_store", metadata: { name: "monitors" } }, names)).toBe(true);
    expect(isManagedAsset(policy, { assetType: "memory", metadata: { name: "overview", memory_store_id: STORE_ID } }, names)).toBe(true);
    expect(isManagedAsset(policy, { assetType: "memory", metadata: { name: "x" }, refs: { memoryStore: "reflections" } }, names)).toBe(true);
    expect(isManagedAsset(policy, { assetType: "memory", metadata: { name: "x" }, refs: { memoryStore: "verity" } }, names)).toBe(false);
    expect(isManagedAsset(policy, { assetType: "skill", metadata: { name: "monitors" } }, names)).toBe(false);
  });

  it("allow content, metadata and the Active switch by default", () => {
    expect(editRulesFor(policy, "memory", true)).toMatchObject({ editable: true, managed: true, content: true, metadata: true, status: true, reason: null });
  });

  it("allow only the Active switch when plans.yaml turns content and metadata off", () => {
    const p = loadPolicyFromDirs([`${process.env.DAM_POLICY_DIR}`]).policy;
    const statusOnly = { ...p, plans: { ...p.plans, managed: { allowStatusSwitch: true, allowContentEdit: false, allowMetadataEdit: false } } };
    const rules = editRulesFor(statusOnly, "memory", true);
    expect(rules).toMatchObject({ editable: true, managed: true, content: false, metadata: false, status: true });
    expect(rules.reason).toBe("Editing memories in managed stores is turned off in this app's plan rules. You can still switch them on or off.");
    const before = { metadata: { name: "overview", status: "ACTIVE", description: "d" }, contentHash: "h1" };
    expect(editViolations(rules, before, { ...before, metadata: { ...before.metadata, status: "INACTIVE" } }, "memory:x")).toEqual([]);
    expect(editViolations(rules, before, { ...before, contentHash: "h2" }, "memory:x").map((r) => r.code)).toEqual(["managed.content"]);
    expect(editViolations(rules, before, { ...before, metadata: { ...before.metadata, description: "e" } }, "memory:x").map((r) => r.code)).toEqual(["managed.metadata"]);
    expect(editViolations(rules, null, before, "memory:x").map((r) => r.code)).toEqual(["managed.create"]);
  });

  it("follow plans.yaml when the switch is turned off", () => {
    const p = loadPolicyFromDirs([`${process.env.DAM_POLICY_DIR}`]).policy;
    const off = { ...p, plans: { ...p.plans, managed: { allowStatusSwitch: false, allowContentEdit: false, allowMetadataEdit: false } } };
    const rules = editRulesFor(off, "memory", true);
    expect(rules.editable).toBe(false);
    expect(editViolations(rules, { metadata: { status: "ACTIVE" }, contentHash: "h" }, { metadata: { status: "INACTIVE" }, contentHash: "h" }, "k")[0]?.code).toBe("edit.not-allowed");
  });

  it("refuse types that are not editable and the switch on types without status", () => {
    expect(editRulesFor(policy, "attachment", false)).toMatchObject({ editable: false });
    const md = editRulesFor(policy, "agents_md", false);
    expect(md).toMatchObject({ editable: true, content: true, status: false });
    const before = { metadata: { agent_type: "GENERIC", status: "ACTIVE" }, contentHash: "a" };
    expect(editViolations(md, before, { metadata: { agent_type: "GENERIC", status: "INACTIVE" }, contentHash: "b" }, "k").map((r) => r.code)).toEqual(["edit.status"]);
  });
});

describe("test profiles", () => {
  it("are read only: release testing was removed on 2026-12-02", () => {
    const rules = editRulesFor(policy, "test_profile", false);
    expect(rules).toMatchObject({ editable: false, content: false, metadata: false, status: false, reason: "Test profile assets can't be edited in this app." });
    const state = { metadata: { name: "api-smoke", target_url: "https://example.com" }, contentHash: "h1" };
    expect(editViolations(rules, null, state, "test_profile:api-smoke").map((r) => r.code)).toEqual(["edit.not-allowed"]);
    expect(editViolations(rules, state, { ...state, contentHash: "h2" }, "test_profile:api-smoke").map((r) => r.code)).toEqual(["edit.not-allowed"]);
    expect(editViolations(rules, state, state, "test_profile:api-smoke")).toEqual([]);
  });
});

describe("skills from the Skills Catalog (skill_type MANAGED)", () => {
  const CATALOG_REASON = "This skill comes from the Skills Catalog, so only its Active switch can change.";
  const catalog = { name: "aws-cost-review", description: "Use when reviewing cost.", agent_types: ["GENERIC"], skill_type: "MANAGED", status: "ACTIVE" };
  const before = { metadata: catalog, contentHash: "h1" };

  it("are recognized by their skill_type, in the type that declares the rule", () => {
    expect(statusOnlyReason(policy, { assetType: "skill", metadata: catalog })).toBe(CATALOG_REASON);
    expect(statusOnlyReason(policy, { assetType: "skill", metadata: { ...catalog, skill_type: "USER" } })).toBeNull();
    expect(statusOnlyReason(policy, { assetType: "skill", metadata: { name: "x" } })).toBeNull();
    expect(statusOnlyReason(policy, { assetType: "memory_store", metadata: { skill_type: "MANAGED" } })).toBeNull();
  });

  it("allow only the Active switch", () => {
    const rules = editRulesForAsset(policy, { assetType: "skill", metadata: catalog }, names);
    expect(rules).toMatchObject({ editable: true, managed: false, statusOnly: true, content: false, metadata: false, status: true, reason: CATALOG_REASON });
    expect(editViolations(rules, before, { ...before, metadata: { ...catalog, status: "INACTIVE" } }, "skill:aws-cost-review")).toEqual([]);
  });

  it("refuse a content change and a metadata change, with the catalog reason", () => {
    const rules = editRulesForAsset(policy, { assetType: "skill", metadata: catalog }, names);
    const content = editViolations(rules, before, { ...before, contentHash: "h2" }, "skill:aws-cost-review");
    expect(content.map((r) => [r.level, r.code, r.message])).toEqual([["error", "managed.content", CATALOG_REASON]]);
    const description = editViolations(rules, before, { ...before, metadata: { ...catalog, description: "Changed." } }, "skill:aws-cost-review");
    expect(description.map((r) => [r.level, r.code, r.path, r.message])).toEqual([["error", "managed.metadata", "metadata.description", CATALOG_REASON]]);
    const unlock = editViolations(rules, before, { ...before, metadata: { ...catalog, skill_type: "USER" } }, "skill:aws-cost-review");
    expect(unlock.map((r) => [r.code, r.path])).toEqual([["managed.metadata", "metadata.skill_type"]]);
  });

  it("leave ordinary skills editable", () => {
    expect(editRulesForAsset(policy, { assetType: "skill", metadata: { ...catalog, skill_type: "USER" } }, names)).toMatchObject({ statusOnly: false, content: true, metadata: true, status: true, reason: null });
  });

  it("keep the switch under plans.yaml when the asset is also managed", () => {
    const p = loadPolicyFromDirs([`${process.env.DAM_POLICY_DIR}`]).policy;
    const off = { ...p, plans: { ...p.plans, managed: { allowStatusSwitch: false, allowContentEdit: true, allowMetadataEdit: true } } };
    // Not managed by name: plans.yaml `managed` doesn't apply, the switch stays on
    expect(editRulesFor(off, "skill", false, CATALOG_REASON)).toMatchObject({ editable: true, status: true, content: false });
    expect(editRulesFor(off, "skill", true, CATALOG_REASON)).toMatchObject({ editable: false, status: false, content: false, reason: CATALOG_REASON });
  });
});

