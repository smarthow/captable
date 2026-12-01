import { describe, expect, it } from "vitest";
import { fixedDecimal } from "./fixed-decimal";

describe("fixedDecimal", () => {
  it.each([
    ["1.5", 4, "1.5000"],
    ["0.295", 2, "0.30"],
    ["0.294", 2, "0.29"],
    ["9.995", 2, "10.00"],
    ["99.5", 0, "100"],
    ["-1.005", 2, "-1.01"],
    ["-0.001", 2, "0.00"],
    ["0.00001", 6, "0.000010"],
    ["12345678901234567.885", 2, "12345678901234567.89"],
    ["007.1", 1, "7.1"],
  ])("%s toFixed(%i) = %s", (value, dp, expected) => {
    expect(fixedDecimal(value).toFixed(dp)).toBe(expected);
  });

  it("returns the original text without decimal places", () => {
    expect(fixedDecimal("1.230").toFixed()).toBe("1.230");
  });

  it("rejects non-decimal input", () => {
    expect(() => fixedDecimal("1e5")).toThrow();
    expect(() => fixedDecimal("abc")).toThrow();
  });
});
