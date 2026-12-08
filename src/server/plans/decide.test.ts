import { describe, expect, it } from "vitest";
import type { DesiredAsset, DesiredFile } from "@/server/packages/types";
import { getAppPolicy } from "@/server/policy";
import { hashDesiredFiles } from "./content";
import { checkItem, type CheckContext, type CheckItemResult, type LiveState } from "./decide";

const policy = getAppPolicy().policy;
const md = (path: string, content: string): DesiredFile => ({ path, encoding: "utf8", content });

function asset(assetType: string, key: string, metadata: Record<string, unknown>, files: DesiredFile[], assetId?: string): DesiredAsset {
  return { assetType, key, metadata, files, ...(assetId ? { assetId } : {}) };
}

/** The live asset that `d` matches exactly (same files, `metadata` unless given). */
function liveOf(d: DesiredAsset, metadata: Record<string, unknown> = d.metadata): LiveState {
  const files = d.files.map((f) => ({ ...hashDesiredFiles([f])[0]!, encoding: f.encoding, content: f.content }));
  return { assetId: d.assetId ?? "ki-live", version: 3, updatedAt: new Date("2026-11-01T00:00:00.000Z"), metadata, files };
}

function upsert(d: DesiredAsset, live: LiveState | null, over: Partial<CheckContext> = {}): CheckItemResult {
  return checkItem(
    { kind: "upsert", assetType: d.assetType, assetKey: d.key, assetId: live?.assetId ?? null, desired: d, baseVersion: live?.version ?? null, baseUpdatedAt: live?.updatedAt ?? null, removeMetadataKeys: [] },
    live,
    { policy, deletesEnabled: true, managed: false, ...over },
  );
}

function remove(assetType: string, key: string, live: LiveState): CheckItemResult {
  return checkItem({ kind: "delete", assetType, assetKey: key, assetId: live.assetId, desired: null, baseVersion: null, baseUpdatedAt: null, removeMetadataKeys: [] }, live, { policy, deletesEnabled: true, managed: false });
}

const errorCodes = (r: CheckItemResult) => r.validation.filter((v) => v.level === "error").map((v) => v.code);

describe("test profiles are read only (release testing was removed on 2026-12-02)", () => {
  const profile = (over: Record<string, unknown> = {}) =>
    asset("test_profile", "api-smoke", { name: "api-smoke", test_agent_type: "releaseApiTesting", target_url: "https://example.com", ...over }, [md("profile.md", "Smoke test\n")], "ki-profile");

  it("refuses to create a test profile", () => {
    const r = upsert({ ...profile(), assetId: undefined }, null);
    expect(errorCodes(r)).toContain("edit.not-allowed");
    expect(r.validation.find((v) => v.code === "edit.not-allowed")!.message).toBe("Test profile assets can't be edited in this app.");
  });

  it("refuses to change the content or the metadata of a test profile", () => {
    const live = liveOf(profile());
    expect(errorCodes(upsert({ ...profile(), files: [md("profile.md", "Changed\n")] }, live))).toContain("edit.not-allowed");
    expect(errorCodes(upsert(profile({ target_url: "https://example.org" }), live))).toContain("edit.not-allowed");
  });

  it("deletes a test profile", () => {
    const live = liveOf(profile());
    const r = remove("test_profile", "api-smoke", live);
    expect(r).toMatchObject({ change: "delete", writeSteps: [{ op: "DeleteAsset" }] });
    expect(errorCodes(r)).toEqual([]);
  });
});

describe("skills from the Skills Catalog (skill_type MANAGED)", () => {
  const catalog = (over: Record<string, unknown> = {}, files = [md("SKILL.md", "# Catalog\n")]) =>
    asset("skill", "aws-cost-review", { name: "aws-cost-review", description: "Use when reviewing AWS cost.", agent_types: ["GENERIC"], skill_type: "MANAGED", status: "ACTIVE", ...over }, files, "ki-catalog");

  it("passes validation: MANAGED is a known skill_type and no new key is sent", () => {
    const r = upsert(catalog(), liveOf(catalog()));
    expect(errorCodes(r)).toEqual([]);
    expect(r.change).toBe("none");
  });

  it("sends no skill_type when only the status changes", () => {
    const r = upsert(catalog({ status: "INACTIVE" }), liveOf(catalog()));
    expect(errorCodes(r)).toEqual([]);
    expect(r.change).toBe("status");
    expect(r.metadataDiff).toEqual([{ key: "status", kind: "changed", before: "ACTIVE", after: "INACTIVE" }]);
  });

  it("refuses a content change, with the catalog reason", () => {
    const r = upsert(catalog({}, [md("SKILL.md", "# Edited\n")]), liveOf(catalog()));
    expect(errorCodes(r)).toEqual(["managed.content"]);
    expect(r.validation[0]!.message).toBe("This skill comes from the Skills Catalog, so only its Active switch can change.");
  });

  it("refuses a description change", () => {
    const r = upsert(catalog({ description: "Use when reviewing something else." }), liveOf(catalog()));
    expect(errorCodes(r)).toEqual(["managed.metadata"]);
    expect(r.validation[0]!.path).toBe("metadata.description");
  });

  it("judges the skill by its live metadata, so a draft can't unlock it by changing skill_type", () => {
    const r = upsert(catalog({ skill_type: "USER", description: "Edited." }), liveOf(catalog()));
    expect(errorCodes(r)).toEqual(["managed.metadata", "managed.metadata"]);
    expect(r.validation.map((v) => v.path)).toEqual(["metadata.description", "metadata.skill_type"]);
  });

  it("deletes a catalog skill", () => {
    const r = remove("skill", "aws-cost-review", liveOf(catalog()));
    expect(r).toMatchObject({ change: "delete", writeSteps: [{ op: "DeleteAsset" }] });
    expect(errorCodes(r)).toEqual([]);
  });

  it("leaves an ordinary skill editable", () => {
    const user = catalog({ skill_type: "USER" });
    expect(errorCodes(upsert(catalog({ skill_type: "USER", description: "Edited." }), liveOf(user)))).toEqual([]);
  });
});

