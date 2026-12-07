import { describe, expect, it } from "vitest";
import { isLeavingLink, type ClickInfo, type LinkInfo } from "./use-leave-guard";

const HERE = "https://app.test/spaces/demo/drafts?tab=edit";
const plain: ClickInfo = { button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false };
const link = (href: string, extra: Partial<LinkInfo> = {}): LinkInfo => ({ href, target: "", download: false, ...extra });

describe("isLeavingLink", () => {
  it("is true for a plain click on a link to another page of the app", () => {
    expect(isLeavingLink(link("https://app.test/spaces/demo/plans"), plain, HERE)).toBe(true);
    expect(isLeavingLink(link("/spaces/demo/plans"), plain, HERE)).toBe(true);
  });

  it("is false for the same pathname, with or without another query or hash", () => {
    expect(isLeavingLink(link("https://app.test/spaces/demo/drafts"), plain, HERE)).toBe(false);
    expect(isLeavingLink(link("https://app.test/spaces/demo/drafts?file=a.md#top"), plain, HERE)).toBe(false);
  });

  it("is false for another origin, a new tab, a download and no link at all", () => {
    expect(isLeavingLink(link("https://example.test/spaces/demo/plans"), plain, HERE)).toBe(false);
    expect(isLeavingLink(link("https://app.test/other", { target: "_blank" }), plain, HERE)).toBe(false);
    expect(isLeavingLink(link("https://app.test/other", { download: true }), plain, HERE)).toBe(false);
    expect(isLeavingLink(null, plain, HERE)).toBe(false);
  });

  it("is false for a modified, non-primary or already handled click", () => {
    const to = link("https://app.test/other");
    for (const click of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }, { defaultPrevented: true }]) {
      expect(isLeavingLink(to, { ...plain, ...click }, HERE)).toBe(false);
    }
  });
});
