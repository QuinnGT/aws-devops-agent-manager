import { describe, expect, it } from "vitest";
import { getAppPolicy } from "@/server/policy";
import { packageToDesiredAssets } from "./desired";
import { exportPackageZip } from "./export";
import { getLayout } from "./layout";
import { packageFromFiles } from "./read";

/**
 * The agent types in agent-types.yaml against package-layouts.yaml: every type
 * has a name and an export folder in each layout, Code Change Risk Analysis has
 * an instructions file, and the two older release types still import and
 * export under their plain names.
 */

const policy = getAppPolicy().policy;
const typeIds = policy.agentTypes.agentTypes.map((a) => a.id);

describe("agent types in the package layouts", () => {
  it("names every agent type in each layout that names agent types, and gives it an export folder", () => {
    const layouts = Object.keys(policy.packageLayouts.layouts);
    expect(layouts).toEqual(expect.arrayContaining(["instruction-folders", "instruction-folders-shared", "agent-space-folders"]));
    for (const name of layouts) {
      const layout = getLayout(policy, name);
      for (const id of typeIds) {
        expect(layout.agentTypeNames[id], `${name} agentTypeNames ${id}`).toBeTruthy();
        if (layout.assetFolders) expect(layout.assetFolders.agentFolders[id], `${name} agentFolders ${id}`).toBeTruthy();
      }
    }
    expect(getLayout(policy, "instruction-folders").agentTypeNames.CODE_CHANGE_RISK_ANALYSIS).toBe("Code Change Risk Analysis");
    expect(getLayout(policy, "agent-space-folders").assetFolders?.agentFolders.CODE_CHANGE_RISK_ANALYSIS).toBe("code-change-risk-analysis");
  });

  it("keeps the older release types under their plain names and folders, so a package written before 2026-12-02 round-trips", () => {
    const names = getLayout(policy, "instruction-folders").agentTypeNames;
    expect(names.RELEASE_READINESS_REVIEW).toBe("Release Readiness Review");
    expect(names.RELEASE_TESTING).toBe("Release Testing");
    const folders = getLayout(policy, "agent-space-folders").assetFolders!.agentFolders;
    expect(folders.RELEASE_READINESS_REVIEW).toBe("release-readiness-review");
    expect(folders.RELEASE_TESTING).toBe("release-testing");
  });

  it("maps instructions/code-change-risk-analysis.md to CODE_CHANGE_RISK_ANALYSIS and exports it to the same file", () => {
    const layout = getLayout(policy);
    expect(layout.instructions?.files["code-change-risk-analysis.md"]).toBe("CODE_CHANGE_RISK_ANALYSIS");
    const pkg = packageFromFiles("demo", { "instructions/code-change-risk-analysis.md": "# Code change risk analysis\n" });
    const mapped = packageToDesiredAssets(pkg, layout, { policy });
    expect(mapped.results.filter((r) => r.code === "package.unmapped-file")).toEqual([]);
    const agent = mapped.assets.find((a) => a.assetType === "agents_md");
    expect(agent?.metadata).toMatchObject({ agent_type: "CODE_CHANGE_RISK_ANALYSIS" });

    const out = exportPackageZip(mapped.assets, layout, { policy, packageName: "demo" });
    expect(out.results.filter((r) => r.code === "export.not-placed")).toEqual([]);
    expect(out.contents.files.get("instructions/code-change-risk-analysis.md")?.toString("utf8")).toBe("# Code change risk analysis\n");
  });

  it("reads and writes the release types in STORE.md agent_types by their plain names", () => {
    const layout = getLayout(policy);
    const store = (types: string) => `---\nstore: demo-store\ndescription: Demo notes. Read when testing.\nagent_types: ${types}\n---\n\nDemo store.\n`;
    const read = (types: string) => packageToDesiredAssets(packageFromFiles("demo", { "memory/demo-store/STORE.md": store(types) }), layout, { policy });

    const mapped = read("Code Change Risk Analysis, Release Readiness Review, Release Testing");
    expect(mapped.results.filter((r) => r.code === "package.agent-type-unknown")).toEqual([]);
    expect(mapped.assets.find((a) => a.assetType === "memory_store")?.metadata.agent_types).toEqual(["CODE_CHANGE_RISK_ANALYSIS", "RELEASE_READINESS_REVIEW", "RELEASE_TESTING"]);

    // Names an older package or console used before the labels in agent-types.yaml changed.
    expect(read("release testing, Release readiness review").assets.find((a) => a.assetType === "memory_store")?.metadata.agent_types).toEqual(["RELEASE_TESTING", "RELEASE_READINESS_REVIEW"]);

    const out = exportPackageZip(mapped.assets, layout, { policy, packageName: "demo" });
    const text = out.contents.files.get("memory/demo-store/STORE.md")!.toString("utf8");
    expect(text).toContain("agent_types: Code Change Risk Analysis, Release Readiness Review, Release Testing");
    expect(text).not.toContain("(retired)");
  });
});
