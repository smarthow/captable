import {
  emptyFixture,
  fullyDilutedFixture,
} from "@/lib/captable-view/__fixtures__/captable-view";
import { d, date, entry } from "@/lib/captable/test-utils";
import { describe, expect, it } from "vitest";
import {
  CONVERTIBLES_KEY,
  OTHERS_KEY,
  POOL_SLICE_KEY,
  STOCK_PLAN_KEY,
  buildOverview,
  fractionToPercent,
  raisedByShareClass,
} from "./build-overview";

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
    const raised = raisedByShareClass(ledger, date("2026-01-01"));
    expect(raised.get("class_seed")?.toString()).toBe("1500000");
    expect(raised.get("class_common")?.toString()).toBe("40");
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
    expect(raisedByShareClass(rows, date("2026-01-01")).size).toBe(0);
  });
});

describe("buildOverview", () => {
  it("takes KPIs from the engine-backed view model", () => {
    const overview = build();
    expect(overview.amountRaised).toEqual({
      amount: "1500100.00",
      currency: "USD",
    });
    expect(overview.fullyDilutedShares).toBe("10250000");
    expect(overview.stakeholderCount).toBe(6);
    expect(overview.isEmpty).toBe(false);
    expect(overview.locale).toBe("en-US");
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
  });

  it("groups the long tail into Others", () => {
    const { ownershipByStakeholder } = build({ maxStakeholderSlices: 2 });
    const others = ownershipByStakeholder.find((s) => s.key === OTHERS_KEY);
    // 0.1463414634 + 0.0487804878 + 0.0390243903 + 0.0243902439
    expect(others?.percent).toBe("25.85");
    expect(ownershipByStakeholder).toHaveLength(4);
  });

  it("summarizes share classes, the stock plan and convertibles", () => {
    const { summary, ownershipByShareClass } = build();
    expect(summary).toEqual([
      {
        id: "class_common",
        name: "Common",
        authorized: "10000000",
        diluted: "7000000",
        ownership: expect.stringMatching(/^0\.6829268292/),
        raised: { amount: "40", currency: "USD" },
      },
      {
        id: "class_seed",
        name: "Series Seed Preferred",
        authorized: "1600000",
        diluted: "1500000",
        ownership: expect.stringMatching(/^0\.1463414634/),
        raised: { amount: "1500000", currency: "USD" },
      },
      {
        id: STOCK_PLAN_KEY,
        name: "Stock plan",
        authorized: "1000000",
        diluted: "1000000",
        ownership: expect.stringMatching(/^0\.0975609756/),
        raised: { amount: "0", currency: "USD" },
      },
    ]);
    expect(ownershipByShareClass.map((s) => [s.key, s.percent])).toEqual([
      ["class_common", "68.29"],
      ["class_seed", "14.63"],
      [STOCK_PLAN_KEY, "9.76"],
      [CONVERTIBLES_KEY, "7.32"],
    ]);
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
  });
});
