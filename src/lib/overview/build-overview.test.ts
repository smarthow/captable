import { toDecimal } from "@/lib/captable";
import {
  emptyFixture,
  fullyDilutedFixture,
} from "@/lib/captable-view/__fixtures__/captable-view";
import type { CapTableViewModel } from "@/lib/captable-view/types";
import { d, date, entry } from "@/lib/captable/test-utils";
import {
  type CapTableInputs,
  buildCapTableViewModel,
} from "@/server/captable/build-view-model";
import { describe, expect, it } from "vitest";
import {
  CONVERTIBLES_KEY,
  OTHERS_KEY,
  type OverviewModel,
  POOL_SLICE_KEY,
  STOCK_PLAN_KEY,
  UNCLASSIFIED_KEY,
  WARRANTS_KEY,
  buildOverview,
  fractionToPercent,
  raisedByShareClass,
} from "./build-overview";

const sumOwnership = (overview: OverviewModel) =>
  overview.summary
    .reduce((sum, row) => sum.plus(toDecimal(row.ownership)), toDecimal("0"))
    .toString();

const ownershipOf = (overview: OverviewModel, id: string) =>
  overview.summary.find((row) => row.id === id)?.ownership ?? "missing";

const withTotals = (
  totals: Partial<CapTableViewModel["totals"]>,
  extra: Partial<CapTableViewModel> = {},
): CapTableViewModel => ({
  ...fullyDilutedFixture,
  ...extra,
  totals: { ...fullyDilutedFixture.totals, ...totals },
});

const ledger = [
  entry({
    type: "ISSUANCE",
    kind: "SHARE",
    shareClassId: "class_seed",
    toStakeholderId: "sh_fund",
    quantity: 1_500_000n,
    amount: d("1500000.00"),
    effectiveDate: date("2025-05-30"),
  }),
  entry({
    type: "ISSUANCE",
    kind: "SHARE",
    shareClassId: "class_common",
    toStakeholderId: "sh_founder_a",
    quantity: 4_000_000n,
    amount: d("40.00"),
    effectiveDate: date("2024-03-05"),
  }),
];

const build = (overrides: Partial<Parameters<typeof buildOverview>[0]> = {}) =>
  buildOverview({
    view: fullyDilutedFixture,
    ledger,
    planReserved: 1_000_000n,
    stakeholderCount: 6,
    ...overrides,
  });

describe("fractionToPercent", () => {
  it("converts exact fractions to two-decimal percentages", () => {
    expect(fractionToPercent("0.3902439024")).toBe("39.02");
    expect(fractionToPercent("1")).toBe("100.00");
    expect(fractionToPercent("0")).toBe("0.00");
  });
});

describe("raisedByShareClass", () => {
  it("sums effective SHARE issuance amounts per class", () => {
    const { byClass, otherCurrencies } = raisedByShareClass(
      ledger,
      date("2026-01-01"),
      "USD",
    );
    expect(byClass.get("class_seed")?.toString()).toBe("1500000");
    expect(byClass.get("class_common")?.toString()).toBe("40");
    expect(otherCurrencies.size).toBe(0);
  });

  it("ignores future, draft, reversed and non-share entries", () => {
    const issued = entry({
      type: "ISSUANCE",
      kind: "SHARE",
      shareClassId: "class_x",
      toStakeholderId: "a",
      quantity: 10n,
      amount: d("10"),
    });
    const rows = [
      issued,
      entry({
        type: "CANCELLATION",
        kind: "SHARE",
        shareClassId: "class_x",
        fromStakeholderId: "a",
        quantity: 10n,
        reversalOfId: issued.id,
      }),
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        shareClassId: "class_x",
        toStakeholderId: "b",
        quantity: 1n,
        amount: d("5"),
        status: "DRAFT",
      }),
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        shareClassId: "class_x",
        toStakeholderId: "b",
        quantity: 1n,
        amount: d("7"),
        effectiveDate: date("2030-01-01"),
      }),
      entry({
        type: "ISSUANCE",
        kind: "SAFE",
        toStakeholderId: "c",
        amount: d("100000"),
      }),
    ];
    expect(
      raisedByShareClass(rows, date("2026-01-01"), "USD").byClass.size,
    ).toBe(0);
  });
});

describe("raisedByShareClass currencies", () => {
  it("keeps share cash in other currencies out of the per-class totals", () => {
    const { byClass, otherCurrencies } = raisedByShareClass(
      [
        entry({
          type: "ISSUANCE",
          kind: "SHARE",
          shareClassId: "cs",
          toStakeholderId: "a",
          quantity: 1n,
          amount: d("100"),
        }),
        entry({
          type: "ISSUANCE",
          kind: "SHARE",
          shareClassId: "cs",
          toStakeholderId: "b",
          quantity: 1n,
          amount: d("70"),
          currency: "EUR",
        }),
      ],
      date("2026-01-01"),
      "USD",
    );
    expect(byClass.get("cs")?.toString()).toBe("100");
    expect(otherCurrencies.get("EUR")?.toString()).toBe("70");
  });
});

describe("buildOverview", () => {
  it("adds outstanding convertible principal to the amount raised", () => {
    const overview = build();
    // 1,500,100.00 equity cash (engine totalInvested) + 750,000.00 principal.
    expect(toDecimal(overview.amountRaised.amount).eq("2250100")).toBe(true);
    expect(overview.amountRaised.currency).toBe("USD");
    expect(overview.raisedBreakdown.equity).toEqual({
      amount: "1500100.00",
      currency: "USD",
    });
    expect(
      toDecimal(overview.raisedBreakdown.convertibles.amount).eq("750000"),
    ).toBe(true);
    expect(overview.raisedBreakdown.otherCurrencies).toEqual([]);
    expect(overview.fullyDilutedShares).toBe("10250000");
    expect(overview.stakeholderCount).toBe(6);
    expect(overview.isEmpty).toBe(false);
    expect(overview.locale).toBe("en-US");
  });

  it("counts a SAFE-funded startup's convertible principal as raised", () => {
    const overview = build({
      view: {
        ...withTotals({ invested: { amount: "100.00", currency: "USD" } }),
        convertibles: {
          ...fullyDilutedFixture.convertibles,
          totals: {
            principal: { amount: "1000000.00", currency: "USD" },
            principalByCurrency: { USD: "1000000.00" },
            principalInOtherCurrencies: false,
            asConvertedShares: "750000",
          },
        },
      },
      ledger: [],
    });
    expect(toDecimal(overview.amountRaised.amount).eq("1000100")).toBe(true);
  });

  it("never adds convertibles in other currencies (real engine rows)", () => {
    const issued = date("2026-01-15");
    const safeTerms = (id: string, holder: string, currency: string) => ({
      id,
      publicId: id.toUpperCase(),
      method: "POST_MONEY_SAFE" as const,
      templateCode: null,
      label: "Post-money SAFE",
      stakeholderId: holder,
      holderName: holder,
      currency,
      issueDate: issued,
      valuationCap: null,
      discountRate: null,
      interestRate: null,
      maturityDate: null,
    });
    const inputs: CapTableInputs = {
      companyId: "company_fx",
      asOf: "2026-11-30",
      mode: "fully-diluted",
      settings: {
        jurisdictionCode: "GENERIC",
        functionalCurrency: "USD",
        locale: "en-US",
      },
      ledger: [
        entry({
          type: "ISSUANCE",
          kind: "SHARE",
          shareClassId: "cs",
          toStakeholderId: "sh_founder",
          quantity: 8_000_000n,
          amount: d("1000000"),
          effectiveDate: issued,
        }),
        entry({
          type: "ISSUANCE",
          kind: "SAFE",
          toStakeholderId: "sh_usd",
          safeId: "safe_usd",
          amount: d("200000"),
          effectiveDate: issued,
        }),
        entry({
          type: "ISSUANCE",
          kind: "SAFE",
          toStakeholderId: "sh_eur",
          safeId: "safe_eur",
          amount: d("500000"),
          currency: "EUR",
          effectiveDate: issued,
        }),
      ],
      equityPlans: [],
      shareClasses: [
        {
          id: "cs",
          name: "Common",
          kind: "COMMON",
          authorizedShares: 10_000_000n,
          parValue: d("0.0001"),
        },
      ],
      stakeholders: [
        { id: "sh_founder", name: "Founder", relationship: "FOUNDER" },
        { id: "sh_usd", name: "USD Angel", relationship: "INVESTOR" },
        { id: "sh_eur", name: "EUR Angel", relationship: "INVESTOR" },
      ],
      instruments: [
        safeTerms("safe_usd", "sh_usd", "USD"),
        safeTerms("safe_eur", "sh_eur", "EUR"),
      ],
      scenario: null,
    };

    const view = buildCapTableViewModel(inputs);
    expect(view.convertibles.totals.principal).toEqual({
      amount: "200000",
      currency: "USD",
    });
    expect(view.convertibles.totals.principalByCurrency).toEqual({
      USD: "200000",
      EUR: "500000",
    });
    expect(view.convertibles.totals.principalInOtherCurrencies).toBe(true);

    const overview = buildOverview({
      view,
      ledger: inputs.ledger,
      planReserved: 0n,
      stakeholderCount: 3,
    });
    // $1,000,000 equity + $200,000 USD SAFE; the EUR 500,000 SAFE is not added.
    expect(overview.amountRaised).toEqual({
      amount: "1200000",
      currency: "USD",
    });
    expect(overview.raisedBreakdown.otherCurrencies).toEqual([
      { amount: "500000", currency: "EUR" },
    ]);
    expect(
      overview.summary.find((row) => row.id === CONVERTIBLES_KEY)?.raised,
    ).toEqual({ amount: "200000", currency: "USD" });
  });

  it("slices ownership by stakeholder, largest first, plus the pool", () => {
    const { ownershipByStakeholder } = build();
    expect(ownershipByStakeholder.map((s) => [s.label, s.percent])).toEqual([
      ["Ada Placeholder", "39.02"],
      ["Bo Example", "29.27"],
      ["Sample Ventures I, L.P.", "14.63"],
      ["Angel Testperson", "4.88"],
      ["Cy Fictional", "3.90"],
      ['Note Holder, "Test" Fund', "2.44"],
      ["Available option pool", "5.85"],
    ]);
    expect(ownershipByStakeholder.at(-1)?.key).toBe(POOL_SLICE_KEY);
    const keys = ownershipByStakeholder.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("groups the long tail into Others", () => {
    const { ownershipByStakeholder } = build({ maxStakeholderSlices: 2 });
    const others = ownershipByStakeholder.find((s) => s.key === OTHERS_KEY);
    // 0.1463414634 + 0.0487804878 + 0.0390243903 + 0.0243902439
    expect(others?.percent).toBe("25.85");
    expect(ownershipByStakeholder).toHaveLength(4);
  });

  it("summarizes classes, stock plan and convertibles with exact ownership", () => {
    const overview = build();
    expect(
      overview.summary.map((row) => [
        row.id,
        row.authorized,
        row.diluted,
        row.raised,
      ]),
    ).toEqual([
      [
        "class_common",
        "10000000",
        "7000000",
        { amount: "40", currency: "USD" },
      ],
      [
        "class_seed",
        "1600000",
        "1500000",
        { amount: "1500000", currency: "USD" },
      ],
      [STOCK_PLAN_KEY, "1000000", "1000000", null],
      [CONVERTIBLES_KEY, null, "750000", { amount: "750000", currency: "USD" }],
    ]);
    // Engine ownershipFractions (largest remainder, 10 decimals).
    expect(
      toDecimal(ownershipOf(overview, "class_common")).eq("0.6829268293"),
    ).toBe(true);
    expect(
      toDecimal(ownershipOf(overview, "class_seed")).eq("0.1463414634"),
    ).toBe(true);
    expect(
      toDecimal(ownershipOf(overview, STOCK_PLAN_KEY)).eq("0.0975609756"),
    ).toBe(true);
    expect(
      toDecimal(ownershipOf(overview, CONVERTIBLES_KEY)).eq("0.0731707317"),
    ).toBe(true);
    expect(sumOwnership(overview)).toBe("1");
    expect(
      overview.ownershipByShareClass.map((s) => [s.key, s.percent]),
    ).toEqual([
      ["class_common", "68.29"],
      ["class_seed", "14.63"],
      [STOCK_PLAN_KEY, "9.76"],
      [CONVERTIBLES_KEY, "7.32"],
    ]);
  });

  it("includes warrants so ownership still sums to 100%", () => {
    const overview = build({
      view: withTotals({ warrants: "100000", total: "10350000" }),
    });
    const row = overview.summary.find((r) => r.id === WARRANTS_KEY);
    expect(row).toMatchObject({
      name: "Warrants",
      authorized: null,
      diluted: "100000",
      raised: null,
    });
    expect(
      toDecimal(ownershipOf(overview, WARRANTS_KEY)).eq("0.0096618358"),
    ).toBe(true);
    expect(sumOwnership(overview)).toBe("1");
    expect(overview.ownershipByShareClass.map((s) => s.key)).toContain(
      WARRANTS_KEY,
    );
  });

  it("shows unclassified shares and money instead of dropping them", () => {
    const overview = build({
      view: withTotals({
        sharesByClass: {
          ...fullyDilutedFixture.totals.sharesByClass,
          class_retired: "50000",
        },
        total: "10300000",
      }),
      ledger: [
        ...ledger,
        entry({
          type: "ISSUANCE",
          kind: "SHARE",
          toStakeholderId: "sh_x",
          quantity: 50_000n,
          amount: d("10"),
          effectiveDate: date("2025-01-01"),
        }),
      ],
    });
    expect(
      overview.summary.find((r) => r.id === UNCLASSIFIED_KEY),
    ).toMatchObject({
      name: "Unclassified",
      diluted: "50000",
      raised: { amount: "10", currency: "USD" },
    });
    expect(sumOwnership(overview)).toBe("1");
  });

  it("handles an empty cap table without dividing by zero", () => {
    const overview = build({
      view: emptyFixture,
      ledger: [],
      planReserved: 0n,
      stakeholderCount: 0,
    });
    expect(overview.isEmpty).toBe(true);
    expect(overview.fullyDilutedShares).toBe("0");
    expect(overview.ownershipByStakeholder).toEqual([]);
    expect(overview.ownershipByShareClass).toEqual([]);
    expect(overview.summary).toEqual([]);
    expect(toDecimal(overview.amountRaised.amount).eq(0)).toBe(true);
  });
});
