import { fixedDecimal } from "@/lib/reports/fixed-decimal";
import {
  assertReportContract,
  createFixtureContext,
  createFixtureDataSource,
} from "@/lib/reports/testing";
import { describe, expect, test } from "vitest";
import { getPack } from "..";
import { Decimal } from "../../captable/decimal";
import {
  contractContext,
  runPackContract,
  validShareIssuance,
} from "../pack-contract";
import type { PackCompanyContext, PackValidationContext } from "../types";
import { brPack } from "./pack";
import { yearEndPositionReport } from "./reports";

runPackContract(brPack);

const day = (s: string) => new Date(`${s}T00:00:00Z`);

const quotas = {
  id: "q",
  name: "Quotas",
  kind: "COMMON" as const,
  authorizedShares: 1_000_000n,
  issued: 100_000n,
  reserved: 0n,
  parValue: new Decimal("1"),
};

const ctx = (
  overrides: Partial<PackCompanyContext> = {},
  subject: PackValidationContext["subject"] = {
    type: "transaction",
    transaction: validShareIssuance({ shareClassId: "q", pricePerShare: null }),
  },
): PackValidationContext => ({
  ...contractContext({
    jurisdictionCode: "BR",
    entityType: "LTDA",
    functionalCurrency: "BRL",
    shareClasses: [quotas],
    ...overrides,
  }),
  subject,
});

const codes = (c: PackValidationContext) =>
  brPack.validate(c).map((i) => `${i.severity}:${i.code}`);

describe("BR pack", () => {
  test("is registered", () => {
    expect(getPack("BR")).toBe(brPack);
  });

  test("issuing quotas requires a contract amendment (Ltda)", () => {
    expect(codes(ctx())).toContain("warning:br.contract_amendment_required");
    expect(codes(ctx({ entityType: "SA" }))).toContain(
      "warning:br.capital_increase_approval_required",
    );
  });

  test("flags capital social inconsistencies as warnings", () => {
    expect(
      codes(
        ctx({
          capital: { declared: new Decimal(90_000), paidIn: new Decimal(0) },
        }),
      ),
    ).toContain("warning:br.capital_social_mismatch");
    expect(
      codes(
        ctx({
          capital: { declared: new Decimal(100_000), paidIn: new Decimal(0) },
        }),
      ).filter((c) => c.includes("capital_social")),
    ).toEqual([]);
  });

  test("options in an Ltda are contractual", () => {
    expect(
      codes(
        ctx(
          {},
          {
            type: "transaction",
            transaction: validShareIssuance({
              kind: "OPTION",
              shareClassId: "q",
            }),
          },
        ),
      ),
    ).toContain("warning:br.ltda_option_plan");
  });

  test("compliance: pending Junta registration, maturities, annual meeting", () => {
    const events = brPack.complianceEvents(
      contractContext({
        jurisdictionCode: "BR",
        entityType: "LTDA",
        asOf: day("2026-12-01"),
        corporateActs: [
          {
            id: "a1",
            kind: "Aumento de capital",
            date: day("2026-11-20"),
            registeredAt: null,
          },
          { id: "a2", kind: "Ata de reunião", date: day("2026-11-20") },
        ],
        convertibles: [
          {
            id: "m1",
            stakeholderId: "sh_1",
            kind: "CONVERTIBLE_NOTE",
            templateCode: "BR_MUTUO_CONVERSIVEL",
            principal: new Decimal(100_000),
            currency: "BRL",
            issueDate: day("2025-01-15"),
            maturityDate: day("2027-01-15"),
          },
        ],
      }),
    );
    expect(events.map((e) => [e.code, e.refs])).toEqual([
      ["br.junta_registration", ["a1"]],
      ["br.convertible_maturity", ["m1"]],
      ["br.annual_meeting", ["company_test"]],
    ]);
    expect(events.map((e) => e.params)).toEqual([
      { title: "Aumento de capital, 2026-11-20" },
      { title: "BR_MUTUO_CONVERSIVEL BRL 100000.00" },
      undefined,
    ]);
  });
});

describe("BR year-end position report", () => {
  const brContext = (fx: string | null) =>
    createFixtureContext({
      asOf: day("2027-01-10"),
      data: createFixtureDataSource({
        stakeholders: async () => [
          {
            id: "sh_1",
            name: "Residente Um",
            email: null,
            institutionName: null,
            type: "INDIVIDUAL",
            relationship: "FOUNDER",
            country: "BR",
            createdAt: day("2024-01-01"),
          },
          {
            id: "sh_2",
            name: "Foreign Fund",
            email: null,
            institutionName: "Foreign Fund",
            type: "INSTITUTION",
            relationship: "INVESTOR",
            country: "US",
            createdAt: day("2024-01-01"),
          },
        ],
        capTable: async ({ asOf, view }) => ({
          asOf,
          view,
          currency: "USD",
          shareClasses: [
            {
              id: "sc_common",
              name: "Common",
              prefix: "CS",
              classType: "COMMON",
              authorizedShares: 10_000_000n,
              issuedShares: 9_000_000n,
              parValue: fixedDecimal("0.00001"),
              currency: "USD",
            },
          ],
          holdings: [
            {
              stakeholderId: "sh_1",
              stakeholderName: "Residente Um",
              sharesByClassId: { sc_common: 6_000_000n },
              options: 0n,
              asConverted: 0n,
              total: 6_000_000n,
              percent: fixedDecimal("66.67"),
              capitalInvested: fixedDecimal("600"),
            },
            {
              stakeholderId: "sh_2",
              stakeholderName: "Foreign Fund",
              sharesByClassId: { sc_common: 3_000_000n },
              options: 0n,
              asConverted: 0n,
              total: 3_000_000n,
              percent: fixedDecimal("33.33"),
              capitalInvested: fixedDecimal("1000000"),
            },
          ],
          poolAvailable: 0n,
          poolPercent: fixedDecimal("0"),
          totalShares: 9_000_000n,
          totalCapitalInvested: fixedDecimal("1000600"),
          assumptions: [],
        }),
        fxRate: async () =>
          fx
            ? {
                rate: fixedDecimal(fx),
                source: "PTAX",
                date: day("2026-12-31"),
              }
            : null,
      }),
    });

  test("renders in every format with an explicit PTAX", async () => {
    await assertReportContract(yearEndPositionReport, brContext(null), {
      year: "2026",
      ptaxRate: "5.4321",
    });
  });

  test("only residents; no year-end conversion of the cost basis", async () => {
    const doc = await yearEndPositionReport.build(brContext("5"), {});
    const cost = doc.tables[1]?.rows ?? [];
    expect(cost.map((r) => r.holder)).toEqual(["Residente Um"]);
    // USD company without per-contribution BRL cost: empty, never 600 × 5.
    expect(cost[0]?.costBrl).toBeNull();
    expect(doc.notes?.join(" ")).toContain("historical acquisition cost");
    expect(doc.title).toContain("31/12/2026");
  });

  test("renders without any PTAX", async () => {
    const doc = await yearEndPositionReport.build(brContext(null), {});
    expect(doc.summary?.find((s) => s.label.includes("PTAX"))?.value).toBe("—");
  });

  test("BRL companies report the cost basis in BRL", async () => {
    const ctx = brContext(null);
    const doc = await yearEndPositionReport.build(
      { ...ctx, company: { ...ctx.company, functionalCurrency: "BRL" } },
      {},
    );
    expect(String(doc.tables[1]?.rows[0]?.costBrl)).toBe("600");
  });

  test("no cash invested (transfer/conversion) is unknown, never R$ 0,00", async () => {
    const ctx = brContext(null);
    const capTable = ctx.data.capTable;
    const doc = await yearEndPositionReport.build(
      {
        ...ctx,
        company: { ...ctx.company, functionalCurrency: "BRL" },
        data: {
          ...ctx.data,
          capTable: async (opts) => {
            const t = await capTable(opts);
            return {
              ...t,
              holdings: t.holdings.map((h) => ({
                ...h,
                capitalInvested: fixedDecimal("0"),
              })),
            };
          },
        },
      },
      {},
    );
    const row = doc.tables[1]?.rows[0];
    expect(row?.cost).toBeNull();
    expect(row?.costBrl).toBeNull();
    expect(doc.notes?.join(" ")).toContain("acquisition cost is unknown");
  });
});
