import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadPolicyFromDirs } from "../loader";
import { journalsSection } from "./journals";

const policyDir = path.resolve(__dirname, "../../../../policy");

describe("journals policy: task types offered by the export form", () => {
  const expected = ["INVESTIGATION", "EVALUATION", "CODE_CHANGE_RISK_ANALYSIS", "RELEASE_READINESS_REVIEW", "RELEASE_TESTING", "SYSTEM_LEARNING"];

  it("offers Code Change Risk Analysis after Investigation and Evaluation, and keeps the older types for old tasks", () => {
    const { policy } = loadPolicyFromDirs([policyDir]);
    expect(policy.journals.selection.taskTypes).toEqual(expected);
  });

  it("has the same list as the default in the schema, for a policy overlay that leaves selection out", () => {
    expect(journalsSection.schema.parse({}).selection.taskTypes).toEqual(expected);
  });
});
