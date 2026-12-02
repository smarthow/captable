import { describe, expect, it } from "vitest";
import {
  EMPTY_LEDGER_FILTER,
  countActiveFilters,
  toLedgerFilter,
} from "./filters";

describe("toLedgerFilter", () => {
  it("returns an empty filter by default", () => {
    expect(toLedgerFilter(EMPTY_LEDGER_FILTER)).toEqual({});
    expect(countActiveFilters(EMPTY_LEDGER_FILTER)).toBe(0);
  });

  it("maps every field", () => {
    const state = {
      types: ["TRANSFER" as const, "EXERCISE" as const],
      security: "class:cls_1",
      stakeholderId: "sh_1",
      from: "2026-01-01",
      to: "2026-03-31",
    };
    expect(toLedgerFilter(state)).toEqual({
      types: ["TRANSFER", "EXERCISE"],
      shareClassId: "cls_1",
      stakeholderId: "sh_1",
      from: new Date("2026-01-01T00:00:00.000Z"),
      to: new Date("2026-03-31T00:00:00.000Z"),
    });
    expect(countActiveFilters(state)).toBe(4);
  });

  it("swaps an inverted date range", () => {
    expect(
      toLedgerFilter({
        ...EMPTY_LEDGER_FILTER,
        from: "2026-03-31",
        to: "2026-01-01",
      }),
    ).toEqual({
      from: new Date("2026-01-01T00:00:00.000Z"),
      to: new Date("2026-03-31T00:00:00.000Z"),
    });
  });

  it("maps equity plans and ignores malformed dates", () => {
    expect(
      toLedgerFilter({
        ...EMPTY_LEDGER_FILTER,
        security: "plan:pl_1",
        from: "01/02/2026",
      }),
    ).toEqual({ equityPlanId: "pl_1" });
  });
});
