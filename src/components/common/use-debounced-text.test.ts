import { describe, expect, it } from "vitest";
import { shouldPush } from "./use-debounced-text";

describe("shouldPush", () => {
  it("pushes when the trimmed text changed", () => {
    expect(shouldPush("deploy", "")).toBe(true);
    expect(shouldPush("", "deploy")).toBe(true);
    expect(shouldPush("deploy now", "deploy")).toBe(true);
  });

  it("does not push the same text again, so a trailing space can't start a request loop", () => {
    expect(shouldPush("deploy", "deploy")).toBe(false);
    expect(shouldPush("deploy ", "deploy")).toBe(false);
    expect(shouldPush("  deploy  ", "deploy")).toBe(false);
    expect(shouldPush("   ", "")).toBe(false);
  });
});
