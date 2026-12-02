import { describe, expect, test, vi } from "vitest";
import { getComplianceEvents } from "./compliance";
import { fakeDb } from "./test-fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({ db: {} }));

/** Full mock for loadLedgerContext + loadPackFacts (GENERIC company). */
function companyDb(valuationExpiresAt: Date) {
  const base = fakeDb({
    valuations: [
      {
        id: "v1",
        type: "INDEPENDENT_APPRAISAL",
        effectiveDate: new Date("2025-01-01T00:00:00Z"),
        expiresAt: valuationExpiresAt,
        fmvPerShare: { toString: () => "1" },
      },
    ],
    shareClasses: [],
  });
  return {
    ...base,
    securityTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    equityPlan: { findMany: vi.fn().mockResolvedValue([]) },
  };
}

describe("getComplianceEvents", () => {
  test("runs the company's pack over the full context (valuation expiry)", async () => {
    const tx = companyDb(new Date("2026-01-10T00:00:00Z"));
    const events = await getComplianceEvents(
      "co_1",
      new Date("2026-01-01T00:00:00Z"),
      { tx: tx as never },
    );
    expect(events.map((e) => e.code)).toEqual(["core.valuation_expiry"]);
    expect(events[0]).toMatchObject({ severity: "warning", refs: ["v1"] });
    expect(tx.valuation.findMany.mock.calls[0]?.[0].where).toEqual({
      companyId: "co_1",
    });
  });

  test("no events when nothing is due", async () => {
    const tx = companyDb(new Date("2027-01-01T00:00:00Z"));
    expect(
      await getComplianceEvents("co_1", new Date("2026-01-01T00:00:00Z"), {
        tx: tx as never,
      }),
    ).toEqual([]);
  });
});
