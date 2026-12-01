import { describe, expect, test } from "vitest";
import {
  BR_ENTITY_TYPES,
  BR_INSTRUMENT_TEMPLATES,
  PtaxRequiredError,
  annualMeetingDueDate,
  brComplianceEvents,
  brYearEndPositionReport,
  subscribedCapital,
  validateCapitalSocial,
  validateInvestimentoAnjo,
} from ".";
import { Decimal } from "../shared/decimal";
import { isoDate } from "../shared/rules";

const D = (n: number | string) => new Decimal(n);
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe("validateCapitalSocial – Ltda", () => {
  const quotas = {
    classId: "q",
    name: "Quotas",
    classType: "COMMON" as const,
    votingRights: true,
    subscribed: 100_000n,
    nominalValue: D("1.00"),
  };

  test("passes when quotas × nominal value equal the capital social", () => {
    expect(
      validateCapitalSocial({
        entityType: "LTDA",
        declaredCapital: D("100000"),
        paidInCapital: D("50000"),
        classes: [quotas],
      }),
    ).toEqual([]);
  });

  test("flags mismatch, missing nominal value and excessive paid-in", () => {
    expect(
      codes(
        validateCapitalSocial({
          entityType: "LTDA",
          declaredCapital: D("90000"),
          paidInCapital: D("95000"),
          classes: [
            quotas,
            { ...quotas, classId: "q2", nominalValue: null, subscribed: 1n },
          ],
        }),
      ),
    ).toEqual([
      "br.quota_nominal_value_required",
      "br.capital_social_mismatch",
      "br.paid_in_exceeds_capital",
    ]);
  });

  test("decimal nominal values do not lose precision", () => {
    expect(
      subscribedCapital([
        { ...quotas, subscribed: 3n, nominalValue: D("0.10") },
      ]).toString(),
    ).toBe("0.3");
  });
});

describe("validateCapitalSocial – S.A.", () => {
  const on = {
    classId: "on",
    name: "ON",
    classType: "COMMON" as const,
    votingRights: true,
    subscribed: 500n,
    nominalValue: null,
    capitalAllocated: D("500"),
  };
  const pn = {
    classId: "pn",
    name: "PN",
    classType: "PREFERRED" as const,
    votingRights: false,
    subscribed: 500n,
    nominalValue: null,
    capitalAllocated: D("500"),
  };

  test("allows non-voting preferred up to 50%", () => {
    expect(
      validateCapitalSocial({
        entityType: "SA",
        declaredCapital: D("1000"),
        paidInCapital: D("1000"),
        classes: [on, pn],
      }),
    ).toEqual([]);
  });

  test("rejects non-voting preferred above 50%", () => {
    expect(
      codes(
        validateCapitalSocial({
          entityType: "SA",
          declaredCapital: D("1001"),
          paidInCapital: D("0"),
          classes: [
            on,
            { ...pn, subscribed: 501n, capitalAllocated: D("501") },
          ],
        }),
      ),
    ).toEqual(["br.non_voting_preferred_limit"]);
  });

  test("checks authorized capital", () => {
    expect(
      codes(
        validateCapitalSocial({
          entityType: "SA",
          declaredCapital: D("1000"),
          paidInCapital: D("100"),
          classes: [on, pn],
          authorizedCapital: D("800"),
        }),
      ),
    ).toEqual(["br.authorized_capital_exceeded"]);
  });
});

describe("validateInvestimentoAnjo", () => {
  const base = {
    instrumentId: "a1",
    principal: D("200000"),
    remunerationMonths: 84,
    redemptionLockMonths: 24,
  };

  test("accepts the statutory limits", () => {
    expect(validateInvestimentoAnjo(base)).toEqual([]);
  });

  test("rejects terms beyond the statute", () => {
    expect(
      codes(
        validateInvestimentoAnjo({
          ...base,
          principal: D(0),
          remunerationMonths: 85,
          redemptionLockMonths: 23,
        }),
      ),
    ).toEqual([
      "br.anjo_principal_required",
      "br.anjo_remuneration_term",
      "br.anjo_redemption_lock",
    ]);
  });
});

describe("BR compliance", () => {
  test("annual meeting within four months of fiscal year end", () => {
    expect(isoDate(annualMeetingDueDate(day("2026-02-01")))).toBe("2026-04-30");
    expect(isoDate(annualMeetingDueDate(day("2026-12-01")))).toBe("2027-04-30");
    expect(isoDate(annualMeetingDueDate(day("2026-08-01"), 6))).toBe(
      "2026-10-31",
    );
  });

  test("aggregates meeting, Junta registration and maturities", () => {
    const events = brComplianceEvents({
      companyId: "co",
      entityType: "LTDA",
      asOf: day("2026-12-01"),
      corporateActs: [
        {
          actId: "act1",
          title: "Aumento de capital",
          signedAt: day("2026-11-20"),
        },
        {
          actId: "act2",
          title: "Já registrado",
          signedAt: day("2026-11-01"),
          registeredAt: day("2026-11-10"),
        },
      ],
      convertibles: [
        {
          instrumentId: "m1",
          title: "Mútuo A",
          maturityDate: day("2027-01-15"),
        },
        {
          instrumentId: "m0",
          title: "Mútuo antigo",
          maturityDate: day("2026-01-15"),
        },
      ],
    });
    expect(events.map((e) => [e.code, isoDate(e.dueDate)])).toEqual([
      ["br.junta_registration", "2026-12-20"],
      ["br.convertible_maturity", "2027-01-15"],
      ["br.annual_meeting", "2027-04-30"],
    ]);
  });
});

describe("brYearEndPositionReport", () => {
  const stakeholders = [
    { id: "s1", name: "Resident B", taxResidence: "BR" },
    { id: "s2", name: "Foreign", taxResidence: "US" },
    { id: "s3", name: "Resident A", taxResidence: "br" },
    { id: "s4", name: "Unknown", taxResidence: null },
  ];
  const holdings = [
    {
      stakeholderId: "s1",
      className: "Common",
      quantity: 1_000n,
      costBasis: D("10.005"),
    },
    {
      stakeholderId: "s1",
      className: "Series A",
      quantity: 500n,
      costBasis: D("5000"),
    },
    {
      stakeholderId: "s2",
      className: "Common",
      quantity: 9_000n,
      costBasis: D("90"),
    },
    {
      stakeholderId: "s3",
      className: "Common",
      quantity: 0n,
      costBasis: D("0"),
    },
  ];

  test("converts resident positions with the PTAX rate", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "usd",
      ptax: { rate: D("5.4321"), date: day("2026-12-31"), quote: "SELL" },
      stakeholders,
      holdings,
      fairValuePerUnit: { "Series A": D("12.5") },
    });
    expect(r.asOf).toBe("2026-12-31");
    expect(r.functionalCurrency).toBe("USD");
    expect(r.rows.map((x) => x.stakeholderId)).toEqual(["s1"]);
    const row = r.rows[0];
    expect(row?.totalCostBasis).toBe("5010.01");
    expect(row?.totalCostBasisBrl).toBe("27214.85");
    expect(row?.lines[1]).toEqual({
      className: "Series A",
      quantity: "500",
      costBasis: "5000.00",
      costBasisBrl: "27160.50",
      fairValue: "6250.00",
      fairValueBrl: "33950.63",
    });
    expect(codes(r.warnings)).toEqual(["br.tax_residence_unknown"]);
  });

  test("uses a stakeholder-level cost basis when classes have none", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "BRL",
      stakeholders: [
        { id: "s1", name: "A", taxResidence: "BR", costBasis: D("1500.5") },
      ],
      holdings: [
        { stakeholderId: "s1", className: "Quotas", quantity: 100n },
        { stakeholderId: "s1", className: "PN", quantity: 50n },
      ],
    });
    expect(r.rows[0]?.lines.map((l) => l.costBasis)).toEqual([null, null]);
    expect(r.rows[0]?.totalCostBasis).toBe("1500.50");
  });

  test("BRL functional currency needs no PTAX", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "BRL",
      stakeholders,
      holdings,
    });
    expect(r.exchangeRate).toBe("1");
    expect(r.rows[0]?.totalCostBasisBrl).toBe("5010.01");
  });

  test("requires PTAX for foreign functional currency", () => {
    expect(() =>
      brYearEndPositionReport({
        year: 2026,
        functionalCurrency: "USD",
        stakeholders,
        holdings,
      }),
    ).toThrow(PtaxRequiredError);
  });

  test("warns when the PTAX date is not at year end", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "USD",
      ptax: { rate: D("5"), date: day("2026-11-30"), quote: "BUY" },
      stakeholders: [],
      holdings: [],
    });
    expect(codes(r.warnings)).toEqual(["br.ptax_date_outside_year_end"]);
  });
});

describe("catalog", () => {
  test("entity defaults reference existing instrument templates", () => {
    const codes = new Set(BR_INSTRUMENT_TEMPLATES.map((t) => t.code));
    for (const e of BR_ENTITY_TYPES) {
      for (const t of e.enabledInstrumentTemplates)
        expect(codes.has(t)).toBe(true);
    }
    expect(BR_ENTITY_TYPES.find((e) => e.code === "LTDA")?.equityUnit).toBe(
      "QUOTA",
    );
  });
});
