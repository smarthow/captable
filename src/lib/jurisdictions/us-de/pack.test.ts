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
  validRoundDraft,
  validShareIssuance,
} from "../pack-contract";
import type { PackCompanyContext, PackValidationContext } from "../types";
import { usDePack } from "./pack";
import { franchiseTaxReport, section83bDeadlinesReport } from "./reports";

runPackContract(usDePack);

const day = (s: string) => new Date(`${s}T00:00:00Z`);

const preferred = {
  id: "class_a",
  name: "Series A Preferred",
  kind: "PREFERRED" as const,
  authorizedShares: 2_000_000n,
  issued: 0n,
  reserved: 0n,
  parValue: new Decimal("0.00001"),
};

const ctx = (
  subject: PackValidationContext["subject"],
  overrides: Partial<PackCompanyContext> = {},
): PackValidationContext => ({
  ...contractContext({
    jurisdictionCode: "US-DE",
    entityType: "C_CORP",
    ...overrides,
  }),
  subject,
});

const codes = (c: PackValidationContext) =>
  usDePack.validate(c).map((i) => `${i.severity}:${i.code}`);

describe("US-DE pack", () => {
  test("is registered", () => {
    expect(getPack("US-DE")).toBe(usDePack);
  });

  test("rejects issuance below par", () => {
    expect(
      codes(
        ctx({
          type: "transaction",
          transaction: validShareIssuance({
            pricePerShare: new Decimal("0.000001"),
          }),
        }),
      ),
    ).toContain("error:us-de.issue_price_below_par");
  });

  test("preferred issuance requires an A&R charter", () => {
    const shareClasses = [...contractContext().shareClasses, preferred];
    const tx = validShareIssuance({ shareClassId: "class_a" });
    expect(
      codes(ctx({ type: "transaction", transaction: tx }, { shareClasses })),
    ).toContain("warning:us-de.preferred_requires_restated_charter");
    expect(
      codes(
        ctx(
          { type: "transaction", transaction: tx },
          { shareClasses, charter: { amendedAndRestated: false } },
        ),
      ),
      // Schema defaults (not A&R, no effective date) mean "unknown": verify.
    ).toContain("warning:us-de.preferred_requires_restated_charter");
    expect(
      codes(
        ctx(
          { type: "transaction", transaction: tx },
          {
            shareClasses,
            // Recorded original charter that is not amended and restated.
            charter: {
              amendedAndRestated: false,
              effectiveDate: day("2024-01-01"),
            },
          },
        ),
      ),
    ).toContain("error:us-de.preferred_requires_restated_charter");
    expect(
      codes(
        ctx(
          { type: "transaction", transaction: tx },
          {
            shareClasses,
            charter: {
              amendedAndRestated: true,
              effectiveDate: day("2025-12-01"),
              authorizedClassIds: ["class_a"],
            },
          },
        ),
      ).filter((c) => c.includes("charter")),
    ).toEqual([]);
  });

  test("new preferred class in a round needs a charter amendment", () => {
    expect(
      codes(
        ctx(
          {
            type: "round",
            round: validRoundDraft({
              shareClassId: null,
              newShareClass: { name: "Series A", kind: "PREFERRED" },
              issuances: [],
            }),
          },
          { charter: { amendedAndRestated: true, authorizedClassIds: [] } },
        ),
      ),
    ).toContain("error:us-de.preferred_requires_restated_charter");
  });

  test("as-converted shares count against authorized, without duplicating core", () => {
    const tx = validShareIssuance({ quantity: 600_000n });
    const result = codes(
      ctx(
        { type: "transaction", transaction: tx },
        { asConvertedByClass: { class_common: 500_000n } },
      ),
    );
    expect(result).toContain("error:us-de.authorized_shares_exceeded");
    expect(result).not.toContain("error:core.authorized_exceeded");

    const over = codes(
      ctx(
        {
          type: "transaction",
          transaction: validShareIssuance({ quantity: 2_000_000n }),
        },
        { asConvertedByClass: { class_common: 500_000n } },
      ),
    );
    expect(over).toContain("error:core.authorized_exceeded");
    expect(over).not.toContain("error:us-de.authorized_shares_exceeded");
  });

  test("option exercise price is checked against the 409A", () => {
    const option = validShareIssuance({
      kind: "OPTION",
      optionId: "opt_1",
      pricePerShare: new Decimal("0.10"),
      effectiveDate: day("2026-01-01"),
    });
    const valuations = [
      {
        id: "v1",
        type: "409A",
        effectiveDate: day("2025-06-01"),
        fmvPerShare: new Decimal("0.25"),
      },
    ];
    expect(
      codes(ctx({ type: "transaction", transaction: option }, { valuations })),
    ).toContain("error:us-de.exercise_price_below_fmv");
    // Valuations not provided by the server: verify, don't block the grant.
    expect(codes(ctx({ type: "transaction", transaction: option }))).toContain(
      "warning:us-de.409a_missing",
    );
    // No 409A on file is missing data, not a violation: never blocks.
    expect(
      codes(
        ctx({ type: "transaction", transaction: option }, { valuations: [] }),
      ),
    ).toContain("warning:us-de.409a_missing");
    // Expired valuation: warning; the price check against it still errors.
    const expired = codes(
      ctx(
        {
          type: "transaction",
          transaction: { ...option, effectiveDate: day("2026-09-01") },
        },
        { valuations },
      ),
    );
    expect(expired).toContain("warning:us-de.409a_expired");
    expect(expired).not.toContain("error:us-de.409a_expired");
    expect(expired).toContain("error:us-de.exercise_price_below_fmv");
    // At or above FMV with a current valuation: nothing.
    expect(
      codes(
        ctx(
          {
            type: "transaction",
            transaction: { ...option, pricePerShare: new Decimal("0.25") },
          },
          { valuations },
        ),
      ).filter((c) => c.includes("409a") || c.includes("fmv")),
    ).toEqual([]);
  });

  test("as-converted check: only the subject's class; rounds don't double-count", () => {
    const shareClasses = [
      ...contractContext().shareClasses,
      { ...preferred, issued: 1_900_000n },
    ];
    // An overflowing class the transaction doesn't touch is not reported.
    expect(
      codes(
        ctx(
          { type: "transaction", transaction: validShareIssuance() },
          { shareClasses, asConvertedByClass: { class_a: 500_000n } },
        ),
      ),
    ).not.toContain("error:us-de.authorized_shares_exceeded");
    // Round issuances already include conversions.
    expect(
      codes(
        ctx(
          {
            type: "round",
            round: {
              shareClassId: "class_common",
              pricePerShare: new Decimal("1"),
              issuances: [{ shareClassId: "class_common", quantity: 900_000n }],
            },
          },
          { asConvertedByClass: { class_common: 900_000n } },
        ),
      ),
    ).not.toContain("error:us-de.authorized_shares_exceeded");
  });

  test("compliance: 83(b) for vesting grants, Form D and annual report", () => {
    const events = usDePack.complianceEvents(
      contractContext({
        jurisdictionCode: "US-DE",
        entityType: "C_CORP",
        asOf: day("2026-12-01"),
        restrictedGrants: [
          {
            id: "g1",
            stakeholderId: "sh_1",
            grantDate: day("2026-11-20"),
            quantity: 1_000n,
            hasVesting: true,
          },
          {
            id: "g_old",
            stakeholderId: "sh_1",
            grantDate: day("2025-01-01"),
            quantity: 1_000n,
            hasVesting: true,
          },
          {
            id: "g_no_vesting",
            stakeholderId: "sh_2",
            grantDate: day("2026-11-25"),
            quantity: 1_000n,
            hasVesting: false,
          },
        ],
        offerings: [
          {
            id: "r1",
            firstSaleDate: day("2026-11-30"),
            amount: new Decimal(500_000),
            currency: "USD",
          },
          // Old round: its Form D deadline passed long ago and filing is
          // not tracked, so it is not raised as overdue forever.
          {
            id: "r_old",
            firstSaleDate: day("2024-03-01"),
            amount: new Decimal(100_000),
            currency: "USD",
          },
        ],
      }),
    );
    expect(events.map((e) => [e.code, e.refs])).toEqual([
      ["us-de.form_d", ["r1"]],
      ["us-de.83b_election", ["g1"]],
      ["us-de.annual_report_franchise_tax", ["company_test"]],
    ]);
    // Rows stay distinguishable when translated ({name} param).
    expect(events.map((e) => e.params)).toEqual([
      { name: "Regulation D offering, 2026-11-30" },
      { name: "1000 sh, 2026-11-20" },
      undefined,
    ]);
  });

  test("compliance rows use holder and round names when provided", () => {
    const events = usDePack.complianceEvents(
      contractContext({
        jurisdictionCode: "US-DE",
        entityType: "C_CORP",
        asOf: day("2026-12-01"),
        restrictedGrants: [
          {
            id: "g1",
            stakeholderId: "sh_1",
            stakeholderName: "Founder One",
            grantDate: day("2026-11-20"),
            quantity: 1_000n,
            hasVesting: true,
          },
        ],
        offerings: [
          {
            id: "r1",
            name: "Seed",
            firstSaleDate: day("2026-11-30"),
            amount: new Decimal(500_000),
            currency: "USD",
          },
        ],
      }),
    );
    expect(events.map((e) => e.params?.name).filter(Boolean)).toEqual([
      "Seed",
      "Founder One",
    ]);
  });
});

describe("US-DE reports", () => {
  test("franchise tax report renders in every format", async () => {
    await assertReportContract(
      franchiseTaxReport,
      createFixtureContext({
        company: {
          ...createFixtureContext().company,
          jurisdictionCode: "US-DE",
        },
      }),
      { totalGrossAssets: "250000" },
    );
  });

  test("franchise tax report recommends APVC for a typical startup", async () => {
    const doc = await franchiseTaxReport.build(createFixtureContext(), {
      totalGrossAssets: "250000",
      largeCorporateFiler: false,
    });
    expect(doc.summary?.[0]?.value).toBe("Assumed Par Value Capital");
    // 12M authorized → $102,165 vs APVC minimum $400, plus $50 fee
    expect(doc.summary?.[3]?.value).toBe("USD 450.00");
  });

  test("franchise tax uses the share classes as of the report date", async () => {
    const base = createFixtureDataSource();
    const asOf = day("2025-12-31");
    const data = createFixtureDataSource({
      // "Now": a later issuance pushed authorized/issued much higher.
      shareClasses: async () =>
        (await base.shareClasses()).map((c) => ({
          ...c,
          authorizedShares: c.authorizedShares * 100n,
          issuedShares: c.issuedShares * 100n,
        })),
      capTable: async (opts) => {
        expect(opts.asOf).toEqual(asOf);
        return await base.capTable(opts);
      },
    });
    const doc = await franchiseTaxReport.build(
      createFixtureContext({ data, asOf }),
      { totalGrossAssets: "250000", largeCorporateFiler: false },
    );
    expect(doc.summary?.[3]?.value).toBe("USD 450.00");
    expect(doc.notes?.join(" ")).toContain("Delaware LLCs");
  });

  test("83(b) report lists vesting share grants", async () => {
    const data = createFixtureDataSource({
      vesting: async () => [
        {
          securityId: "s1",
          securityRef: "CS-1",
          securityKind: "SHARE",
          stakeholderName: "Founder A",
          quantity: 1_000n,
          vestingStartDate: day("2026-11-20"),
          cliffMonths: 12,
          vestingMonths: 48,
          vested: 0n,
          unvested: 1_000n,
          nextVestingDate: day("2027-11-20"),
          issueDate: day("2026-11-20"),
        },
        {
          securityId: "o1",
          securityRef: "OP-1",
          securityKind: "OPTION",
          stakeholderName: "Employee",
          quantity: 1_000n,
          vestingStartDate: day("2026-11-20"),
          cliffMonths: 12,
          vestingMonths: 48,
          vested: 0n,
          unvested: 1_000n,
          nextVestingDate: null,
          issueDate: day("2026-11-20"),
        },
      ],
    });
    const c = createFixtureContext({ data, asOf: day("2026-12-01") });
    await assertReportContract(section83bDeadlinesReport, c);
    const doc = await section83bDeadlinesReport.build(c, {});
    expect(doc.tables[0]?.rows.map((r) => r.grant)).toEqual(["CS-1"]);
  });
});
