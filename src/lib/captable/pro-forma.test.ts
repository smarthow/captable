import { describe, expect, test } from "vitest";
import { modelPricedRound } from "./pro-forma";
import { d, date } from "./test-utils";
import type { ConvertibleInstrument, ProFormaRoundInput } from "./types";

const round = (over: Partial<ProFormaRoundInput> = {}): ProFormaRoundInput => ({
  roundDate: date("2025-01-01"),
  currency: "USD",
  preMoneyValuation: d("10000000"),
  investments: [{ stakeholderId: "lead", amount: d("2500000") }],
  existingSharesAndGrants: 8_000_000n,
  existingAvailablePool: 2_000_000n,
  convertibles: [],
  ...over,
});

const safe = (over: Partial<ConvertibleInstrument>): ConvertibleInstrument => ({
  id: "safe",
  stakeholderId: "safe-inv",
  method: "POST_MONEY_SAFE",
  principal: d("1000000"),
  currency: "USD",
  issueDate: date("2024-01-01"),
  ...over,
});

describe("modelPricedRound", () => {
  test("no convertibles, no pool target: price = pre / FD", () => {
    const r = modelPricedRound(round());
    expect(r.pricePerShare.toString()).toBe("1");
    expect(r.poolIncrease).toBe(0n);
    expect(r.preMoneyFullyDilutedShares).toBe(10_000_000n);
    expect(r.newInvestorShares).toEqual([
      { stakeholderId: "lead", amount: d("2500000"), shares: 2_500_000n },
    ]);
    expect(r.postMoneyFullyDilutedShares).toBe(12_500_000n);
    expect(r.postMoneyValuation.toString()).toBe("12500000");
    expect(r.postMoneyAvailablePool).toBe(2_000_000n);
  });

  test("option pool shuffle: pool reaches target % of post-money, created pre-money", () => {
    // S_pre = 9,000,000 / (1 - 0.1 * 24M/18M) = 10,384,615.38…; ΔP = S_pre - 9.5M
    const r = modelPricedRound(
      round({
        preMoneyValuation: d("18000000"),
        investments: [{ stakeholderId: "lead", amount: d("6000000") }],
        existingSharesAndGrants: 9_000_000n,
        existingAvailablePool: 500_000n,
        targetPoolPct: d("0.1"),
      }),
    );
    expect(r.poolIncrease).toBe(884_616n);
    expect(r.pricePerShare.toString()).toBe("1.7333");
    expect(r.preMoneyFullyDilutedShares).toBe(10_384_616n);
    // 6,000,000 / 1.7333 (price rounded down to 4 dp) = 3,461,605.03…
    expect(r.newInvestorShares[0]?.shares).toBe(3_461_605n);
    expect(r.postMoneyFullyDilutedShares).toBe(13_846_221n);
    const poolPct = d(r.postMoneyAvailablePool.toString()).div(
      r.postMoneyFullyDilutedShares.toString(),
    );
    expect(poolPct.minus("0.1").abs().lt("0.0001")).toBe(true);
    expect(r.assumptions[1]).toMatch(
      /Pool increased by 884616 shares pre-money to reach 10%/,
    );
  });

  test("existing pool above target: no increase", () => {
    const r = modelPricedRound(round({ targetPoolPct: d("0.05") }));
    expect(r.poolIncrease).toBe(0n);
    expect(r.assumptions[1]).toMatch(/already meets the 5% target/);
  });

  test("post-money SAFE owns exactly cap-implied % of Company Capitalization", () => {
    // C = 0.1 · (10M + C) → C = 1,111,111.1…; safe price = 10M / 11,111,111 ≈ 0.90; round price = 20M / 11,111,111 = 1.80
    const r = modelPricedRound(
      round({
        preMoneyValuation: d("20000000"),
        investments: [{ stakeholderId: "lead", amount: d("5000000") }],
        existingSharesAndGrants: 9_000_000n,
        existingAvailablePool: 1_000_000n,
        convertibles: [safe({ valuationCap: d("10000000") })],
      }),
    );
    const [c] = r.conversions;
    expect(c).toMatchObject({
      priceBasis: "CAP",
      shares: 1_111_111n,
      stakeholderId: "safe-inv",
    });
    expect(c?.conversionPrice.toDecimalPlaces(6).toString()).toBe("0.9");
    expect(r.pricePerShare.toString()).toBe("1.8");
    expect(r.preMoneyFullyDilutedShares).toBe(11_111_111n);
    expect(r.newInvestorShares[0]?.shares).toBe(2_777_777n);
    expect(r.postMoneyFullyDilutedShares).toBe(13_888_888n);
    // 1,111,111 / 13,888,888 ≈ 8% post-money
    expect(c?.postMoneyOwnership?.toString()).toBe("0.0799999971");
    // 10% of pre-money capitalization
    expect(
      d((c?.shares ?? 0n).toString())
        .div(r.preMoneyFullyDilutedShares.toString())
        .toDecimalPlaces(6)
        .toString(),
    ).toBe("0.1");
  });

  test("post-money SAFEs near 100% of capitalization solve exactly", () => {
    // $9M at a $10M post-money cap owns 90%: C = 0.9 · (1M + C) → C = 9M shares
    const r = modelPricedRound(
      round({
        preMoneyValuation: d("20000000"),
        investments: [],
        existingSharesAndGrants: 1_000_000n,
        existingAvailablePool: 0n,
        convertibles: [
          safe({ principal: d("9000000"), valuationCap: d("10000000") }),
        ],
      }),
    );
    expect(r.conversions[0]).toMatchObject({
      priceBasis: "CAP",
      shares: 9_000_000n,
    });
    expect(r.preMoneyFullyDilutedShares).toBe(10_000_000n);
    expect(r.pricePerShare.toString()).toBe("2");
  });

  test("several SAFEs at 99.9% of capitalization still solve", () => {
    const r = modelPricedRound(
      round({
        investments: [],
        existingSharesAndGrants: 1_000n,
        existingAvailablePool: 0n,
        convertibles: [
          safe({
            id: "a",
            principal: d("5000000"),
            valuationCap: d("10000000"),
          }),
          safe({
            id: "b",
            principal: d("4990000"),
            valuationCap: d("10000000"),
          }),
        ],
      }),
    );
    // ΣC = 0.999 · (1000 + ΣC) → ΣC = 999,000
    const total = r.conversions.reduce((s, c) => s + c.shares, 0n);
    expect(total >= 998_999n && total <= 999_000n).toBe(true);
  });

  test("convertibles claiming ≥100% of capitalization raise a clear error", () => {
    expect(() =>
      modelPricedRound(
        round({
          convertibles: [
            safe({ principal: d("10000000"), valuationCap: d("10000000") }),
          ],
        }),
      ),
    ).toThrow(/100% or more/);
  });

  test("note with pre-money cap, discount and simple interest", () => {
    // amount = 500k · 1.08 = 540k; cap price = 8M / 10M = 0.80 beats 0.8 × 1.8735
    const r = modelPricedRound(
      round({
        roundDate: date("2024-12-31"),
        preMoneyValuation: d("20000000"),
        investments: [{ stakeholderId: "lead", amount: d("5000000") }],
        existingSharesAndGrants: 9_000_000n,
        existingAvailablePool: 1_000_000n,
        convertibles: [
          safe({
            id: "note",
            method: "CONVERTIBLE_NOTE",
            principal: d("500000"),
            valuationCap: d("8000000"),
            discountRate: d("0.2"),
            accruedInterest: d("40000"), // 8% simple for one year, computed by interest.ts (W6)
          }),
        ],
      }),
    );
    expect(r.conversions[0]).toMatchObject({
      priceBasis: "CAP",
      shares: 675_000n,
    });
    expect(r.conversions[0]?.conversionAmount.toString()).toBe("540000");
    expect(r.pricePerShare.toString()).toBe("1.8735");
    expect(r.newInvestorShares[0]?.shares).toBe(2_668_801n);
  });

  test("pre-money SAFE cap is measured against capitalization including the pool increase", () => {
    const r = modelPricedRound(
      round({
        preMoneyValuation: d("20000000"),
        investments: [{ stakeholderId: "lead", amount: d("5000000") }],
        existingSharesAndGrants: 9_000_000n,
        existingAvailablePool: 0n,
        targetPoolPct: d("0.1"),
        convertibles: [
          safe({ method: "PRE_MONEY_SAFE", valuationCap: d("5000000") }),
        ],
      }),
    );
    const capitalization = 9_000_000n + r.poolIncrease;
    const expectedShares = d("1000000")
      .div(d("5000000").div(capitalization.toString()))
      .floor();
    expect(r.conversions[0]?.shares.toString()).toBe(expectedShares.toString());
  });

  test("discount-only SAFE converts at discounted round price", () => {
    const r = modelPricedRound(
      round({
        convertibles: [
          safe({ principal: d("800000"), discountRate: d("0.2") }),
        ],
      }),
    );
    const [c] = r.conversions;
    expect(c?.priceBasis).toBe("DISCOUNT");
    expect(c?.conversionPrice.toString()).toBe(
      r.pricePerShare.mul("0.8").toString(),
    );
  });

  test("MFN SAFE adopts a later SAFE's cap", () => {
    const r = modelPricedRound(
      round({
        convertibles: [
          safe({
            id: "mfn",
            method: "MFN_SAFE",
            issueDate: date("2024-01-01"),
            principal: d("100000"),
          }),
          safe({
            id: "capped",
            valuationCap: d("5000000"),
            issueDate: date("2024-03-01"),
            principal: d("100000"),
          }),
        ],
      }),
    );
    const [mfn, capped] = r.conversions;
    expect(mfn?.priceBasis).toBe("CAP");
    expect(mfn?.shares).toBe(capped?.shares);
    expect(mfn?.assumptions[0]).toMatch(/adopts terms from capped/);
  });

  test("small prices keep at least 4 significant digits; explicit scale honored", () => {
    const tiny = modelPricedRound(
      round({ preMoneyValuation: d("12345"), investments: [] }),
    );
    expect(tiny.pricePerShare.toString()).toBe("0.001234");
    const fixed = modelPricedRound(
      round({ preMoneyValuation: d("12345"), investments: [], priceScale: 5 }),
    );
    expect(fixed.pricePerShare.toString()).toBe("0.00123");
  });

  test("post-round table with holders, conversions, investors and pool sums to 100%", () => {
    const r = modelPricedRound(
      round({
        preMoneyValuation: d("20000000"),
        investments: [{ stakeholderId: "lead", amount: d("5000000") }],
        existingSharesAndGrants: 9_000_000n,
        existingHoldings: [
          { stakeholderId: "founder-a", shares: 6_000_000n },
          { stakeholderId: "founder-b", shares: 3_000_000n },
        ],
        existingAvailablePool: 1_000_000n,
        convertibles: [safe({ valuationCap: d("10000000") })],
      }),
    );
    const table = r.postRoundTable ?? [];
    expect(table.map((row) => [row.holderId, row.shares])).toEqual([
      ["founder-a", 6_000_000n],
      ["founder-b", 3_000_000n],
      ["safe-inv", 1_111_111n],
      ["lead", 2_777_777n],
      ["__available_pool__", 1_000_000n],
    ]);
    expect(table.reduce((s, row) => s + row.shares, 0n)).toBe(
      r.postMoneyFullyDilutedShares,
    );
    expect(
      table.reduce((s, row) => s.plus(row.ownership), d(0)).toString(),
    ).toBe("1");
  });

  test("existingHoldings must reconcile", () => {
    expect(() =>
      modelPricedRound(
        round({ existingHoldings: [{ stakeholderId: "a", shares: 1n }] }),
      ),
    ).toThrow(/must sum/);
    expect(modelPricedRound(round()).postRoundTable).toBeUndefined();
  });

  test("invalid inputs", () => {
    expect(() =>
      modelPricedRound(round({ preMoneyValuation: d("0") })),
    ).toThrow(/preMoneyValuation/);
    expect(() =>
      modelPricedRound(
        round({ investments: [{ stakeholderId: "x", amount: d("-1") }] }),
      ),
    ).toThrow(/non-negative/);
    expect(() => modelPricedRound(round({ targetPoolPct: d("1") }))).toThrow(
      /\[0, 1\)/,
    );
    expect(() =>
      modelPricedRound(
        round({
          preMoneyValuation: d("1"),
          investments: [{ stakeholderId: "x", amount: d("10") }],
          targetPoolPct: d("0.5"),
        }),
      ),
    ).toThrow(/too large/);
    expect(() =>
      modelPricedRound(
        round({ preMoneyValuation: d("1"), investments: [], priceScale: 2 }),
      ),
    ).toThrow(/rounds to zero/);
  });

  test("property: post-money FD = pre-money FD + new shares; investors never get more than paid for", () => {
    for (const [pre, money, pool] of [
      ["5000000", "1000000", "0.1"],
      ["30000000", "10000000", "0.15"],
      ["1234567.89", "250000", "0"],
    ] as const) {
      const r = modelPricedRound(
        round({
          preMoneyValuation: d(pre),
          investments: [
            { stakeholderId: "a", amount: d(money) },
            { stakeholderId: "b", amount: d("12345.67") },
          ],
          targetPoolPct: d(pool),
          convertibles: [
            safe({ valuationCap: d(pre) }),
            safe({ id: "s2", discountRate: d("0.1"), principal: d("50000") }),
          ],
        }),
      );
      const newShares = r.newInvestorShares.reduce((s, i) => s + i.shares, 0n);
      expect(r.postMoneyFullyDilutedShares).toBe(
        r.preMoneyFullyDilutedShares + newShares,
      );
      for (const i of r.newInvestorShares) {
        expect(r.pricePerShare.mul(i.shares.toString()).lte(i.amount)).toBe(
          true,
        );
      }
    }
  });
});
