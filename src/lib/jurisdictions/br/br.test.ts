import { Decimal } from "@/lib/captable/decimal";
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
import { isoDate } from "../shared/rules";

const D = (n: number | string) => new Decimal(n);
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe("validateCapitalSocial – Ltda", () => {
  const quotas = {
    classId: "q",
    name: "Quotas",
    classType: "COMMON" as const,
    voting: "FULL" as const,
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

  test("class-level issues carry shareClassId", () => {
    const issues = validateCapitalSocial({
      entityType: "LTDA",
      declaredCapital: D("0"),
      paidInCapital: D("0"),
      classes: [
        { ...quotas, classId: "q9", nominalValue: null, subscribed: 0n },
      ],
    });
    expect(issues[0]?.shareClassId).toBe("q9");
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
    voting: "FULL" as const,
    subscribed: 500n,
    nominalValue: null,
    capitalAllocated: D("500"),
  };
  const pn = {
    classId: "pn",
    name: "PN",
    classType: "PREFERRED" as const,
    voting: "NONE" as const,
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

  test("restricted-vote preferred counts toward the 50% limit", () => {
    expect(
      codes(
        validateCapitalSocial({
          entityType: "SA",
          declaredCapital: D("1001"),
          paidInCapital: D("0"),
          classes: [
            on,
            {
              ...pn,
              voting: "RESTRICTED",
              subscribed: 501n,
              capitalAllocated: D("501"),
            },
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
    contractMonths: 84,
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

  test("caps the contract at 7 years (§ 1º)", () => {
    expect(
      codes(validateInvestimentoAnjo({ ...base, contractMonths: 85 })),
    ).toEqual(["br.anjo_contract_term"]);
  });

  test("rejects NaN, negative and fractional months", () => {
    expect(
      codes(
        validateInvestimentoAnjo({
          ...base,
          contractMonths: Number.NaN,
          remunerationMonths: -1,
          redemptionLockMonths: 24.5,
        }),
      ),
    ).toEqual([
      "br.anjo_invalid_months",
      "br.anjo_invalid_months",
      "br.anjo_invalid_months",
    ]);
  });

  test("only ME/EPP may take angel contributions", () => {
    expect(
      codes(
        validateInvestimentoAnjo({ ...base, company: { entityType: "SA" } }),
      ),
    ).toEqual(["br.anjo_requires_me_epp"]);
    expect(
      codes(validateInvestimentoAnjo({ ...base, company: { size: "OTHER" } })),
    ).toEqual(["br.anjo_requires_me_epp"]);
    expect(
      validateInvestimentoAnjo({
        ...base,
        company: { entityType: "LTDA", size: "EPP" },
      }),
    ).toEqual([]);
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

  test("a missed annual meeting becomes an overdue event", () => {
    const base = {
      companyId: "co",
      asOf: day("2026-12-01"),
      corporateActs: [],
      convertibles: [],
    };
    const missed = brComplianceEvents({
      ...base,
      entityType: "LTDA",
      lastAnnualMeetingAt: day("2025-04-10"), // approved FY2024, not FY2025
    });
    expect(missed.map((e) => [e.code, isoDate(e.dueDate), e.severity])).toEqual(
      [
        ["br.annual_meeting_overdue", "2026-04-30", "error"],
        ["br.annual_meeting", "2027-04-30", "info"],
      ],
    );
    const held = brComplianceEvents({
      ...base,
      entityType: "SA",
      lastAnnualMeetingAt: day("2026-04-20"),
    });
    expect(held.map((e) => e.code)).not.toContain(
      "br.annual_meeting_overdue_sa",
    );
    // Unknown (undefined) keeps the previous behaviour.
    expect(
      brComplianceEvents({ ...base, entityType: "LTDA" }).map((e) => e.code),
    ).toEqual(["br.annual_meeting"]);
  });

  test("aggregates meeting, Junta registration and maturities (incl. overdue)", () => {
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
          instrument: "BR_MUTUO_CONVERSIVEL",
          amount: "100000.00",
          currency: "BRL",
          maturityDate: day("2027-01-15"),
        },
        {
          instrumentId: "m0",
          instrument: "BR_MUTUO_CONVERSIVEL",
          amount: "100000.00",
          currency: "BRL",
          maturityDate: day("2026-01-15"),
        },
      ],
    });
    expect(events.map((e) => [e.code, isoDate(e.dueDate), e.severity])).toEqual(
      [
        // Matured but still outstanding (not converted or repaid): overdue.
        ["br.convertible_maturity", "2026-01-15", "error"],
        ["br.junta_registration", "2026-12-21", "warning"],
        ["br.convertible_maturity", "2027-01-15", "info"],
        ["br.annual_meeting", "2027-04-30", "info"],
      ],
    );
  });
});

describe("BR compliance params", () => {
  test("S.A. uses the AGO code; events carry names for translation", () => {
    const events = brComplianceEvents({
      companyId: "co",
      entityType: "SA",
      asOf: day("2026-12-01"),
      corporateActs: [
        {
          actId: "a1",
          title: "Aumento de capital",
          signedAt: day("2026-11-20"),
        },
        {
          actId: "a2",
          title: "Eleição de diretoria",
          signedAt: day("2026-11-21"),
        },
      ],
      convertibles: [
        {
          instrumentId: "m1",
          instrument: "BR_MUTUO_CONVERSIVEL",
          amount: "100000.00",
          currency: "BRL",
          maturityDate: day("2027-01-15"),
        },
      ],
    });
    expect(events.map((e) => [e.code, e.params])).toEqual([
      [
        "br.junta_registration",
        { act: "Aumento de capital", date: "2026-11-20" },
      ],
      [
        "br.junta_registration",
        { act: "Eleição de diretoria", date: "2026-11-21" },
      ],
      [
        "br.convertible_maturity",
        {
          instrument: "BR_MUTUO_CONVERSIVEL",
          amount: "100000.00",
          currency: "BRL",
        },
      ],
      ["br.annual_shareholders_meeting", undefined],
    ]);
    expect(events[0]?.title).toBe(
      "Arquivamento na Junta Comercial – Aumento de capital",
    );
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
      // Historical cost: contributions converted at their payment-date PTAX.
      costBasisBrl: D("52.03"),
    },
    {
      stakeholderId: "s1",
      className: "Series A",
      quantity: 500n,
      costBasis: D("5000"),
      costBasisBrl: D("26000"),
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
    {
      stakeholderId: "s4",
      className: "Common",
      quantity: 5n,
      costBasis: D("1"),
    },
  ];

  test("keeps historical BRL cost; year-end PTAX only converts fair value", () => {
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
    // Not 5010.005 × 5.4321: cost basis never moves with the exchange rate.
    expect(row?.totalCostBasisBrl).toBe("26052.03");
    expect(row?.lines[1]).toEqual({
      className: "Series A",
      quantity: "500",
      priorQuantity: null,
      costBasis: "5000.00",
      costBasisBrl: "26000.00",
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

  test("warns instead of converting when historical BRL cost is missing", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "USD",
      ptax: { rate: D("5.4321"), date: day("2026-12-31"), quote: "SELL" },
      stakeholders: [{ id: "s1", name: "A", taxResidence: "BR" }],
      holdings: [
        {
          stakeholderId: "s1",
          className: "Common",
          quantity: 10n,
          costBasis: D("100"),
        },
      ],
    });
    expect(r.rows[0]?.lines[0]?.costBasisBrl).toBeNull();
    expect(r.rows[0]?.totalCostBasisBrl).toBeNull();
    expect(codes(r.warnings)).toEqual(["br.historical_brl_cost_missing"]);
  });

  test("uses a stakeholder-level historical BRL cost", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "USD",
      ptax: { rate: D("5.4321"), date: day("2026-12-31"), quote: "SELL" },
      stakeholders: [
        {
          id: "s1",
          name: "A",
          taxResidence: "BR",
          costBasis: D("100"),
          costBasisBrl: D("520"),
        },
      ],
      holdings: [{ stakeholderId: "s1", className: "Common", quantity: 10n }],
    });
    expect(r.rows[0]?.totalCostBasisBrl).toBe("520.00");
    expect(r.warnings).toEqual([]);
  });

  test("never reports a silent zero: unknown cost → null + warning (BRL)", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "BRL",
      stakeholders: [{ id: "s1", name: "Sócia", taxResidence: "BR" }],
      holdings: [
        {
          stakeholderId: "s1",
          className: "Quotas",
          quantity: 100n,
          costBasis: D("100"),
        },
        // Received by transfer / conversion: no cash issuance, cost unknown.
        { stakeholderId: "s1", className: "Quotas B", quantity: 50n },
      ],
    });
    expect(r.rows[0]?.totalCostBasis).toBeNull();
    expect(r.rows[0]?.totalCostBasisBrl).toBeNull();
    expect(r.rows[0]?.lines[1]?.costBasisBrl).toBeNull();
    expect(codes(r.warnings)).toEqual(["br.cost_basis_missing"]);
  });

  test("keeps residents whose position went to zero during the year", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "BRL",
      stakeholders: [
        { id: "s1", name: "Ex-sócia", taxResidence: "BR" },
        { id: "s2", name: "Never held", taxResidence: null },
      ],
      holdings: [
        {
          stakeholderId: "s1",
          className: "Quotas",
          quantity: 0n,
          priorQuantity: 100n,
          costBasis: D("100"),
        },
      ],
    });
    expect(r.rows[0]?.lines[0]).toMatchObject({
      quantity: "0",
      priorQuantity: "100",
    });
    // No tax_residence_unknown for someone holding nothing.
    expect(r.warnings).toEqual([]);
  });

  test("a fully disposed line without cost does not null the total", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "BRL",
      stakeholders: [{ id: "s1", name: "Sócia", taxResidence: "BR" }],
      holdings: [
        {
          stakeholderId: "s1",
          className: "Quotas",
          quantity: 100n,
          costBasis: D("100"),
        },
        // Sold during the year: only the prior-year column matters.
        {
          stakeholderId: "s1",
          className: "Quotas B",
          quantity: 0n,
          priorQuantity: 40n,
        },
      ],
    });
    expect(r.rows[0]?.totalCostBasis).toBe("100.00");
    expect(r.rows[0]?.totalCostBasisBrl).toBe("100.00");
    expect(r.rows[0]?.lines).toHaveLength(2);
    expect(r.warnings).toEqual([]);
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

  test("requires PTAX only to convert fair values", () => {
    expect(() =>
      brYearEndPositionReport({
        year: 2026,
        functionalCurrency: "USD",
        stakeholders,
        holdings,
        fairValuePerUnit: { "Series A": D("12.5") },
      }),
    ).toThrow(PtaxRequiredError);
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "USD",
      stakeholders,
      holdings,
    });
    expect(r.exchangeRate).toBeNull();
    expect(r.rows[0]?.totalCostBasisBrl).toBe("26052.03");
  });

  test("exchangeRateDate only with a positive PTAX", () => {
    const r = brYearEndPositionReport({
      year: 2026,
      functionalCurrency: "USD",
      ptax: { rate: D("0"), date: day("2026-12-31"), quote: "SELL" },
      stakeholders: [],
      holdings: [],
    });
    expect(r.exchangeRate).toBeNull();
    expect(r.exchangeRateDate).toBeNull();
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
    // Investimento-anjo is ME/EPP only; an S.A. can never be ME/EPP.
    expect(
      BR_ENTITY_TYPES.find((e) => e.code === "SA")?.enabledInstrumentTemplates,
    ).toEqual(["BR_MUTUO_CONVERSIVEL"]);
  });
});
