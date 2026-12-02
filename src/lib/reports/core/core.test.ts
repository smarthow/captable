import { Decimal } from "@/lib/captable/decimal";
import { describe, expect, it, vi } from "vitest";
import { resolveAvailableReports } from "../registry";
import { renderCsv } from "../renderers/csv";
import {
  assertReportContract,
  createFixtureContext,
  createFixtureDataSource,
} from "../testing";
import { captableDetailedReport, captableSummaryReport } from "./captable";
import { CORE_REPORTS } from "./index";
import {
  securitiesLedgerReport,
  stakeholdersReport,
  vestingScheduleReport,
} from "./registers";

const csvLines = (csv: string) => csv.slice(1).trimEnd().split("\r\n");

describe("core reports", () => {
  it("are valid registry entries", () => {
    expect(resolveAvailableReports(CORE_REPORTS, null)).toHaveLength(5);
  });

  it.each(CORE_REPORTS.map((r) => [r.id, r] as const))(
    "%s satisfies the report contract",
    async (_id, report) => {
      await assertReportContract(report);
    },
    30_000,
  );
});

describe("captable-summary", () => {
  it("passes asOf and view to the engine and totals to exactly 100%", async () => {
    const data = createFixtureDataSource();
    const spy = vi.spyOn(data, "capTable");
    const ctx = createFixtureContext({ data });
    const doc = await captableSummaryReport.build(ctx, {
      view: "fully-diluted",
    });

    expect(spy).toHaveBeenCalledWith({ asOf: ctx.asOf, view: "fully-diluted" });
    const lines = csvLines(renderCsv(doc));
    expect(lines[0]).toBe(
      "Stakeholder,Shares,Options & warrants,Convertibles (as-converted),Fully diluted,Ownership %,Capital invested (USD)",
    );
    expect(lines).toContain("Jane Founder,8000000,0,0,8000000,80.0000,80.00");
    expect(lines).toContain(
      "Equity plan pool (available),0,0,0,500000,5.0000,",
    );
    expect(lines.at(-1)).toBe("Total,9500000,0,0,10000000,100.0000,1500080.00");
    expect(doc.summary).toContainEqual({
      label: "Capital invested",
      value: "$1,500,080.00",
    });
  });

  it("omits FD-only columns and the pool in the outstanding view", async () => {
    const doc = await captableSummaryReport.build(createFixtureContext(), {
      view: "outstanding",
    });
    const lines = csvLines(renderCsv(doc));
    expect(lines[0]).toBe(
      "Stakeholder,Shares,Outstanding,Ownership %,Capital invested (USD)",
    );
    expect(lines.some((l) => l.startsWith("Equity plan pool"))).toBe(false);
    expect(lines.at(-1)).toBe("Total,9500000,9500000,100.0000,1500080.00");
  });

  it("defaults to the fully diluted view", () => {
    expect(captableSummaryReport.params?.parse({})).toEqual({
      view: "fully-diluted",
    });
  });

  it("surfaces engine assumptions as notes", async () => {
    const base = createFixtureDataSource();
    const data = createFixtureDataSource({
      capTable: async (opts) => ({
        ...(await base.capTable(opts)),
        assumptions: ["SAFEs converted at the post-money valuation cap."],
      }),
    });
    const doc = await captableSummaryReport.build(
      createFixtureContext({ data }),
      { view: "fully-diluted" },
    );
    expect(doc.notes).toContain(
      "SAFEs converted at the post-money valuation cap.",
    );
  });
});

describe("captable-detailed", () => {
  it("builds the class matrix and share class table", async () => {
    const doc = await captableDetailedReport.build(createFixtureContext(), {
      view: "fully-diluted",
    });
    const [matrix, classes] = doc.tables;
    expect(matrix?.columns.map((c) => c.header)).toEqual([
      "Stakeholder",
      "Common",
      "Series Seed Preferred",
      "Options & warrants",
      "Convertibles (as-converted)",
      "Fully diluted",
      "Ownership %",
    ]);
    expect(matrix?.totals).toMatchObject({
      "class:sc_common": 8_000_000n,
      "class:sc_seed": 1_500_000n,
      total: 10_000_000n,
    });
    expect(classes?.rows[0]).toMatchObject({
      authorized: 10_000_000n,
      issued: 8_000_000n,
      available: 2_000_000n,
    });
    expect(csvLines(renderCsv(doc))).toContain(
      "Common,CS,COMMON,10000000,8000000,2000000,0.000010,USD",
    );
  });
  it("takes share classes from the as-of cap table, not today's list", async () => {
    const base = createFixtureDataSource();
    const today = vi.fn(base.shareClasses);
    const data = createFixtureDataSource({
      shareClasses: today,
      capTable: async (opts) => {
        const table = await base.capTable(opts);
        // As of the requested date only Common existed, with fewer shares.
        const [common] = table.shareClasses;
        return {
          ...table,
          shareClasses: common ? [{ ...common, issuedShares: 6_000_000n }] : [],
        };
      },
    });
    const doc = await captableDetailedReport.build(
      createFixtureContext({ data }),
      { view: "fully-diluted" },
    );
    expect(today).not.toHaveBeenCalled();
    const [matrix, classes] = doc.tables;
    expect(matrix?.columns.map((c) => c.header)).not.toContain(
      "Series Seed Preferred",
    );
    expect(classes?.rows).toHaveLength(1);
    expect(classes?.rows[0]).toMatchObject({
      issued: 6_000_000n,
      available: 4_000_000n,
    });
  });
});

describe("securities-ledger", () => {
  it("sorts by effective date then creation and keeps original currency", async () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    const base = {
      securityKind: "SHARE",
      securityRef: null,
      shareClassName: "Common",
      fromStakeholderName: null,
      toStakeholderName: "A",
      pricePerShare: null,
      amount: new Decimal("10"),
      reversalOfId: null,
    };
    const data = createFixtureDataSource({
      ledger: async () => [
        {
          ...base,
          id: "t3",
          type: "TRANSFER",
          effectiveDate: d("2024-03-01"),
          quantity: 5n,
          currency: "USD",
          createdAt: d("2024-03-02"),
        },
        {
          ...base,
          id: "t2",
          type: "CANCELLATION",
          effectiveDate: d("2024-02-01"),
          quantity: 1n,
          currency: "BRL",
          createdAt: d("2024-02-03"),
          reversalOfId: "t1",
        },
        {
          ...base,
          id: "t1",
          type: "ISSUANCE",
          effectiveDate: d("2024-02-01"),
          quantity: 10n,
          currency: "BRL",
          createdAt: d("2024-02-01"),
        },
      ],
    });
    const doc = await securitiesLedgerReport.build(
      createFixtureContext({ data }),
      {},
    );
    expect(doc.tables[0]?.rows.map((r) => r.id)).toEqual(["t1", "t2", "t3"]);
    expect(doc.tables[0]?.rows[1]).toMatchObject({
      currency: "BRL",
      reversalOf: "t1",
    });
  });
});

describe("stakeholders", () => {
  it("lists every stakeholder", async () => {
    const doc = await stakeholdersReport.build(createFixtureContext(), {});
    expect(doc.tables[0]?.rows.map((r) => r.name)).toEqual([
      "Jane Founder",
      "Example Ventures LP",
    ]);
    expect(doc.asOf).toBeUndefined();
  });
});

describe("vesting-schedule", () => {
  it("totals vested and unvested quantities", async () => {
    const doc = await vestingScheduleReport.build(createFixtureContext(), {});
    expect(doc.tables[0]?.totals).toMatchObject({
      quantity: 8_000_000n,
      vested: 4_000_000n,
      unvested: 4_000_000n,
    });
    expect(doc.summary).toContainEqual({ label: "Vested", value: "4,000,000" });
  });
});
