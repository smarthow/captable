import { describe, expect, test } from "vitest";
import { parseCapTableSearchParams } from "./search-params";

describe("parseCapTableSearchParams", () => {
  test("defaults to fully diluted, today", () => {
    expect(parseCapTableSearchParams({})).toEqual({ mode: "fully-diluted" });
  });

  test("reads valid values", () => {
    expect(
      parseCapTableSearchParams({ mode: "outstanding", asOf: "2025-12-31" }),
    ).toEqual({ mode: "outstanding", asOf: "2025-12-31" });
  });

  test("drops each invalid value independently", () => {
    expect(
      parseCapTableSearchParams({ mode: "outstanding", asOf: "2025-02-30" }),
    ).toEqual({ mode: "outstanding" });
    expect(
      parseCapTableSearchParams({ mode: "bogus", asOf: "2025-01-31" }),
    ).toEqual({ mode: "fully-diluted", asOf: "2025-01-31" });
  });

  test("uses the first value of repeated params", () => {
    expect(
      parseCapTableSearchParams({ mode: ["outstanding", "fully-diluted"] }),
    ).toEqual({ mode: "outstanding" });
  });
});
