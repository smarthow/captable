import { Decimal } from "@/lib/captable/decimal";
import { describe, expect, test } from "vitest";
import {
  US_DE_ENTITY_TYPES,
  US_DE_INSTRUMENT_TEMPLATES,
  assumedParValueCapitalMethod,
  authorizedSharesMethod,
  delawareAnnualReportDueDate,
  delawareLlcTaxDueDate,
  estimateDelawareFranchiseTax,
  formDDeadline,
  section83bDeadline,
  section83bReport,
  usDeComplianceEvents,
  validateAuthorizedShares,
  validateOptionExercisePrice,
  validateParValue,
  validatePreferredRequiresRestatedCharter,
} from ".";
import { isoDate } from "../shared/rules";

const D = (n: number | string) => new Decimal(n);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

describe("Delaware franchise tax – Authorized Shares method", () => {
  test.each([
    [5_000n, "175"],
    [5_001n, "250"],
    [10_000n, "250"],
    [10_001n, "335"],
    [20_000n, "335"],
    [20_001n, "420"],
    [10_000_000n, "85165"],
    [1_000_000_000n, "200000"], // capped at the maximum
  ])("%s authorized shares → $%s", (authorized, expected) => {
    const r = authorizedSharesMethod([
      { name: "Common", authorizedShares: authorized, parValue: D("0.00001") },
    ]);
    expect(r.tax.toString()).toBe(expected);
  });

  test("sums authorized shares across all classes", () => {
    const r = authorizedSharesMethod([
      { name: "Common", authorizedShares: 8_000_000n, parValue: D("0.00001") },
      {
        name: "Series A",
        authorizedShares: 2_000_000n,
        parValue: D("0.00001"),
      },
    ]);
    expect(r.totalAuthorizedShares).toBe(10_000_000n);
    expect(r.tax.toString()).toBe("85165");
  });
});

describe("Delaware franchise tax – Assumed Par Value Capital method", () => {
  test("typical startup pays the $400 minimum", () => {
    const r = assumedParValueCapitalMethod({
      shareClasses: [
        {
          name: "Common",
          authorizedShares: 10_000_000n,
          parValue: D("0.00001"),
        },
      ],
      issuedShares: 5_000_000n,
      totalGrossAssets: D(100_000),
    });
    expect(r.available).toBe(true);
    if (!r.available) return;
    expect(r.assumedPar.toString()).toBe("0.02");
    expect(r.assumedParValueCapital.toString()).toBe("200000");
    expect(r.tax.toString()).toBe("400");
  });

  test("charges $400 per million or portion thereof", () => {
    const r = assumedParValueCapitalMethod({
      shareClasses: [
        {
          name: "Common",
          authorizedShares: 10_000_000n,
          parValue: D("0.0001"),
        },
      ],
      issuedShares: 4_000_000n,
      totalGrossAssets: D(1_000_000),
    });
    if (!r.available) throw new Error("expected available");
    // assumed par 0.25 → APVC 2,500,000 → 3 portions × $400
    expect(r.assumedParValueCapital.toString()).toBe("2500000");
    expect(r.tax.toString()).toBe("1200");
  });

  test("uses stated par when it exceeds assumed par, assumed par for no-par", () => {
    const r = assumedParValueCapitalMethod({
      shareClasses: [
        { name: "Common", authorizedShares: 1_000_000n, parValue: D("1") },
        { name: "No-par", authorizedShares: 1_000_000n, parValue: null },
      ],
      issuedShares: 1_000_000n,
      totalGrossAssets: D(100_000),
    });
    if (!r.available) throw new Error("expected available");
    expect(r.lines[0]?.appliedPar.toString()).toBe("1");
    expect(r.lines[1]?.appliedPar.toString()).toBe("0.1");
    expect(r.assumedParValueCapital.toString()).toBe("1100000");
  });

  test("assumed par is carried to six decimal places", () => {
    const r = assumedParValueCapitalMethod({
      shareClasses: [
        {
          name: "Common",
          authorizedShares: 3_000_000n,
          parValue: D("0.000001"),
        },
      ],
      issuedShares: 3_000_000n,
      totalGrossAssets: D(1_000),
    });
    if (!r.available) throw new Error("expected available");
    expect(r.assumedPar.toString()).toBe("0.000333");
  });

  test("unavailable without issued shares", () => {
    const r = assumedParValueCapitalMethod({
      shareClasses: [],
      issuedShares: 0n,
      totalGrossAssets: D(0),
    });
    expect(r.available).toBe(false);
  });
});

describe("estimateDelawareFranchiseTax", () => {
  test("recommends the lower method and adds the $50 report fee", () => {
    const e = estimateDelawareFranchiseTax({
      shareClasses: [
        {
          name: "Common",
          authorizedShares: 10_000_000n,
          parValue: D("0.00001"),
        },
      ],
      issuedShares: 6_000_000n,
      totalGrossAssets: D(250_000),
    });
    expect(e.recommendedMethod).toBe("ASSUMED_PAR_VALUE_CAPITAL");
    expect(e.franchiseTax.toString()).toBe("400");
    expect(e.totalDue.toString()).toBe("450");
  });

  test("falls back to Authorized Shares when no shares are issued", () => {
    const e = estimateDelawareFranchiseTax({
      shareClasses: [
        { name: "Common", authorizedShares: 5_000n, parValue: D("0.001") },
      ],
      issuedShares: 0n,
      totalGrossAssets: D(0),
    });
    expect(e.recommendedMethod).toBe("AUTHORIZED_SHARES");
    expect(e.totalDue.toString()).toBe("225");
  });

  test("large corporate filers pay the flat amount", () => {
    const e = estimateDelawareFranchiseTax({
      shareClasses: [
        { name: "Common", authorizedShares: 10_000n, parValue: D("0.01") },
      ],
      issuedShares: 10_000n,
      totalGrossAssets: D(1),
      largeCorporateFiler: true,
    });
    expect(e.franchiseTax.toString()).toBe("250000");
  });
});

describe("validateAuthorizedShares", () => {
  const base = {
    classId: "cls_common",
    name: "Common",
    authorizedShares: 10_000_000n,
    issuedShares: 7_000_000n,
    reservedShares: 1_500_000n,
    asConvertedShares: 1_000_000n,
  };

  test("passes when issued + pool + as-converted fit", () => {
    expect(validateAuthorizedShares([base])).toEqual([]);
  });

  test("counts pool, as-converted and pending shares", () => {
    const issues = validateAuthorizedShares([
      { ...base, pendingShares: 600_000n },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.code).toBe("us-de.authorized_shares_exceeded");
    expect(issues[0]?.params?.shortfall).toBe("100000");
  });
});

describe("validateParValue", () => {
  const c = { classId: "c1", name: "Common" };

  test("accepts typical startup par", () => {
    expect(validateParValue({ ...c, parValue: D("0.00001") })).toEqual([]);
  });

  test("accepts no-par stock", () => {
    expect(validateParValue({ ...c, parValue: null })).toEqual([]);
  });

  test("rejects excessive precision", () => {
    const issues = validateParValue({ ...c, parValue: D("0.000000001") });
    expect(issues.map((i) => i.code)).toEqual(["us-de.par_value_precision"]);
  });

  test("rejects negative par", () => {
    const issues = validateParValue({ ...c, parValue: D("-1") });
    expect(issues.map((i) => i.code)).toEqual(["us-de.par_value_negative"]);
  });

  test("rejects issuance below par", () => {
    const issues = validateParValue({
      ...c,
      parValue: D("0.01"),
      issuePricePerShare: D("0.001"),
    });
    expect(issues.map((i) => i.code)).toEqual(["us-de.issue_price_below_par"]);
  });
});

describe("validatePreferredRequiresRestatedCharter", () => {
  const pref = {
    classId: "cls_a",
    name: "Series A Preferred",
    classType: "PREFERRED" as const,
    issueDate: day("2026-06-01"),
  };

  test("ignores common stock", () => {
    expect(
      validatePreferredRequiresRestatedCharter({
        ...pref,
        classType: "COMMON",
        charter: null,
      }),
    ).toEqual([]);
  });

  test("requires an A&R charter effective by the issue date", () => {
    expect(
      validatePreferredRequiresRestatedCharter({ ...pref, charter: null }),
    ).toHaveLength(1);
    expect(
      validatePreferredRequiresRestatedCharter({
        ...pref,
        charter: {
          amendedAndRestated: true,
          effectiveDate: day("2026-06-02"),
          authorizedClassIds: ["cls_a"],
        },
      }),
    ).toHaveLength(1);
  });

  test("requires the class to be authorized by the charter", () => {
    expect(
      validatePreferredRequiresRestatedCharter({
        ...pref,
        charter: {
          amendedAndRestated: true,
          effectiveDate: day("2026-05-01"),
          authorizedClassIds: ["other"],
        },
      }),
    ).toHaveLength(1);
  });

  test("passes with a valid A&R charter", () => {
    expect(
      validatePreferredRequiresRestatedCharter({
        ...pref,
        charter: {
          amendedAndRestated: true,
          effectiveDate: day("2026-06-01"),
          authorizedClassIds: ["cls_a"],
        },
      }),
    ).toEqual([]);
  });
});

describe("validateOptionExercisePrice", () => {
  const valuations = [
    { id: "v1", fmvPerShare: D("0.10"), effectiveDate: day("2025-01-15") },
    { id: "v2", fmvPerShare: D("0.25"), effectiveDate: day("2026-01-10") },
  ];
  const grant = { grantId: "g1", valuations };

  const codes = (input: Parameters<typeof validateOptionExercisePrice>[0]) =>
    validateOptionExercisePrice(input).map((i) => i.code);

  test("uses the latest valuation effective at grant date", () => {
    expect(
      codes({
        ...grant,
        grantDate: day("2026-03-01"),
        exercisePrice: D("0.25"),
      }),
    ).toEqual([]);
    expect(
      codes({
        ...grant,
        grantDate: day("2026-03-01"),
        exercisePrice: D("0.24"),
      }),
    ).toEqual(["us-de.exercise_price_below_fmv"]);
    expect(
      codes({
        ...grant,
        grantDate: day("2025-06-01"),
        exercisePrice: D("0.10"),
      }),
    ).toEqual([]);
  });

  test("flags expired valuations (12 months by default)", () => {
    expect(
      codes({ ...grant, grantDate: day("2027-01-10"), exercisePrice: D("1") }),
    ).toEqual(["us-de.409a_expired"]);
    expect(
      codes({ ...grant, grantDate: day("2027-01-09"), exercisePrice: D("1") }),
    ).toEqual([]);
  });

  test("respects an explicit expiry (e.g. material event)", () => {
    expect(
      codes({
        grantId: "g1",
        grantDate: day("2026-04-01"),
        exercisePrice: D("1"),
        valuations: [
          {
            id: "v",
            fmvPerShare: D("0.5"),
            effectiveDate: day("2026-01-01"),
            expiresAt: day("2026-03-15"),
          },
        ],
      }),
    ).toEqual(["us-de.409a_expired"]);
  });

  test("requires a valuation", () => {
    expect(
      codes({ ...grant, grantDate: day("2024-01-01"), exercisePrice: D("1") }),
    ).toEqual(["us-de.409a_missing"]);
  });

  test("ISOs to 10% holders need 110% of FMV", () => {
    const g = { ...grant, grantDate: day("2026-03-01") };
    expect(
      codes({ ...g, exercisePrice: D("0.27"), isoToTenPercentHolder: true }),
    ).toEqual(["us-de.exercise_price_below_fmv"]);
    expect(
      codes({ ...g, exercisePrice: D("0.275"), isoToTenPercentHolder: true }),
    ).toEqual([]);
  });
});

describe("compliance deadlines", () => {
  test("83(b) is 30 days after transfer, rolled to the next business day", () => {
    // 2026-01-05 + 30 = 2026-02-04 (Wednesday)
    expect(isoDate(section83bDeadline(day("2026-01-05")))).toBe("2026-02-04");
    // 2026-01-01 + 30 = 2026-01-31 (Saturday) → Monday 2026-02-02
    expect(isoDate(section83bDeadline(day("2026-01-01")))).toBe("2026-02-02");
    // holiday on the Monday pushes to Tuesday
    expect(
      isoDate(section83bDeadline(day("2026-01-01"), new Set(["2026-02-02"]))),
    ).toBe("2026-02-03");
  });

  test("Form D is 15 days after first sale", () => {
    expect(isoDate(formDDeadline(day("2026-03-02")))).toBe("2026-03-17");
    // 2026-03-06 + 15 = 2026-03-21 (Saturday) → 2026-03-23
    expect(isoDate(formDDeadline(day("2026-03-06")))).toBe("2026-03-23");
  });

  test("annual report is due on the next March 1", () => {
    expect(isoDate(delawareAnnualReportDueDate(day("2026-02-10")))).toBe(
      "2026-03-01",
    );
    expect(isoDate(delawareAnnualReportDueDate(day("2026-03-01")))).toBe(
      "2026-03-01",
    );
    expect(isoDate(delawareAnnualReportDueDate(day("2026-03-02")))).toBe(
      "2027-03-01",
    );
    expect(isoDate(delawareLlcTaxDueDate(day("2026-07-01")))).toBe(
      "2027-06-01",
    );
  });

  test("usDeComplianceEvents aggregates and sorts events", () => {
    const events = usDeComplianceEvents({
      companyId: "co_1",
      entityType: "C_CORP",
      asOf: day("2026-12-01"),
      restrictedGrants: [
        {
          grantId: "g1",
          stakeholderName: "Founder A",
          transferDate: day("2026-11-20"),
        },
        {
          grantId: "g2",
          stakeholderName: "Founder B",
          transferDate: day("2026-11-20"),
          electionFiledAt: day("2026-11-25"),
        },
      ],
      offerings: [
        {
          offeringId: "r1",
          name: "Seed",
          firstSaleDate: day("2026-11-30"),
        },
      ],
    });
    expect(events.map((e) => [e.code, isoDate(e.dueDate)])).toEqual([
      ["us-de.form_d", "2026-12-15"],
      ["us-de.83b_election", "2026-12-21"],
      ["us-de.annual_report_franchise_tax", "2027-03-01"],
    ]);
    expect(events.map((e) => e.severity)).toEqual([
      "warning",
      "warning",
      "info",
    ]);
    expect(events[0]?.refs).toEqual(["r1"]);
    expect(events.map((e) => e.params)).toEqual([
      { name: "Seed" },
      { name: "Founder A" },
      undefined,
    ]);
  });

  test("LLCs get the annual tax instead of the annual report", () => {
    const events = usDeComplianceEvents({
      companyId: "co_1",
      entityType: "LLC",
      asOf: day("2026-12-01"),
      restrictedGrants: [],
      offerings: [],
    });
    expect(events.map((e) => e.code)).toEqual(["us-de.llc_annual_tax"]);
  });

  test("83(b) report shows status per grant", () => {
    const rows = section83bReport(
      [
        { grantId: "a", stakeholderName: "A", transferDate: day("2026-10-01") },
        { grantId: "b", stakeholderName: "B", transferDate: day("2026-11-25") },
        {
          grantId: "c",
          stakeholderName: "C",
          transferDate: day("2026-10-01"),
          electionFiledAt: day("2026-10-10"),
        },
      ],
      day("2026-12-01"),
    );
    expect(rows.map((r) => [r.grantId, r.status, r.daysRemaining])).toEqual([
      ["a", "MISSED", -29],
      ["c", "FILED", -29],
      ["b", "OPEN", 24],
    ]);
  });
});

describe("catalog", () => {
  test("C-corp defaults reference existing instrument templates", () => {
    const codes = new Set(US_DE_INSTRUMENT_TEMPLATES.map((t) => t.code));
    for (const e of US_DE_ENTITY_TYPES) {
      for (const t of e.enabledInstrumentTemplates) {
        expect(codes.has(t)).toBe(true);
      }
    }
  });
});
