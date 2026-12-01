import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { buildCharter } = await import("./adapter");

const classes = [
  { id: "common", authorizedInCharter: true },
  { id: "series-a", authorizedInCharter: false },
];

describe("buildCharter", () => {
  it("is unknown (undefined) when the company has no settings row", () => {
    expect(
      buildCharter(
        {
          configured: false,
          charterAmendedAndRestated: false,
          charterEffectiveDate: null,
        },
        classes,
      ),
    ).toBeUndefined();
  });

  it("lists only classes authorized in the charter", () => {
    const effectiveDate = new Date("2026-11-12");
    expect(
      buildCharter(
        {
          configured: true,
          charterAmendedAndRestated: true,
          charterEffectiveDate: effectiveDate,
        },
        classes,
      ),
    ).toEqual({
      amendedAndRestated: true,
      effectiveDate,
      authorizedClassIds: ["common"],
    });
  });
});
