import { describe, expect, it } from "vitest";
import { wantsUnpushedCount } from "./home";

describe("wantsUnpushedCount", () => {
  it("is true only for a viewer who can manage the space, on a repository with push off", () => {
    expect(wantsUnpushedCount(true, { pushEnabled: false })).toBe(true);
  });

  it("is false when push is on, because the callout is never shown", () => {
    expect(wantsUnpushedCount(true, { pushEnabled: true })).toBe(false);
  });

  it("is false for a viewer who cannot manage the space", () => {
    expect(wantsUnpushedCount(false, { pushEnabled: false })).toBe(false);
  });

  it("is false when the space has no history repository", () => {
    expect(wantsUnpushedCount(true, null)).toBe(false);
  });
});
