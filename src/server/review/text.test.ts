import { describe, expect, it } from "vitest";
import { parseLooseJson, safeErrorMessage } from "./text";

describe("safeErrorMessage", () => {
  it("redacts credential-like strings and caps the length", () => {
    expect(safeErrorMessage(new Error("key AKIAIOSFODNN7EXAMPLE leaked"))).toBe("key [redacted] leaked");
    expect(safeErrorMessage(new TypeError("Authorization: Bearer xyz"))).toBe("TypeError: Authorization: [redacted] xyz");
    expect(safeErrorMessage(new Error("x".repeat(2000))).length).toBeLessThanOrEqual(601);
  });
});

describe("parseLooseJson", () => {
  it("parses loose JSON", () => {
    expect(parseLooseJson('noise {"a":1} more')).toEqual({ a: 1 });
    expect(parseLooseJson("```\n{\"a\":2}\n```")).toEqual({ a: 2 });
    expect(parseLooseJson("[1,2]")).toEqual([1, 2]);
    expect(parseLooseJson("nothing")).toBeNull();
  });
});
