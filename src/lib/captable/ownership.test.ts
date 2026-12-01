import { describe, expect, test } from "vitest";
import { Decimal } from "./decimal";
import { POOL_KEY, buildCapTable, ownershipFractions } from "./ownership";
import { positionsAsOf } from "./positions";
import { d, date, entry, randInt, rng } from "./test-utils";
import type { ConversionResult, EquityPlanInput } from "./types";

const sum = (values: Iterable<Decimal>) =>
  [...values].reduce((s, v) => s.plus(v), new Decimal(0));

describe("ownershipFractions", () => {
  test("thirds sum to exactly 1 with deterministic remainder assignment", () => {
    const f = ownershipFractions(
      new Map([
        ["a", 1n],
        ["b", 1n],
        ["c", 1n],
      ]),
      4,
    );
    expect([...f.values()].map(String)).toEqual(["0.3334", "0.3333", "0.3333"]);
    expect(sum(f.values()).toString()).toBe("1");
  });

  test("largest remainder wins", () => {
    const f = ownershipFractions(
      new Map([
        ["a", 2n],
        ["b", 1n],
      ]),
      2,
    );
    expect(f.get("a")?.toString()).toBe("0.67");
    expect(f.get("b")?.toString()).toBe("0.33");
  });

  test("all-zero holdings give zeros; zero holders get zero", () => {
    expect(
      [...ownershipFractions(new Map([["a", 0n]])).values()].map(String),
    ).toEqual(["0"]);
    const f = ownershipFractions(
      new Map([
        ["a", 0n],
        ["b", 7n],
        ["c", 3n],
      ]),
      1,
    );
    expect(f.get("a")?.toString()).toBe("0");
    expect(sum(f.values()).toString()).toBe("1");
  });

  test("rejects bad input", () => {
    expect(() => ownershipFractions(new Map([["a", -1n]]))).toThrow(RangeError);
    expect(() => ownershipFractions(new Map([["a", 1n]]), 31)).toThrow(
      RangeError,
    );
    expect(() => ownershipFractions(new Map([["a", 1n]]), 1.5)).toThrow(
      RangeError,
    );
  });

  test("property: fractions always sum to exactly 1 and are within one unit of exact", () => {
    const r = rng(20261201);
    for (let run = 0; run < 300; run++) {
      const n = randInt(r, 1, 40);
      const scale = randInt(r, 0, 12);
      const holdings = new Map<string, bigint>();
      for (let i = 0; i < n; i++) {
        const big = r() < 0.2;
        holdings.set(
          `h${i}`,
          BigInt(randInt(r, 0, big ? 2_000_000_000 : 10_000)) *
            (big ? 1_000n : 1n),
        );
      }
      const total = [...holdings.values()].reduce((s, q) => s + q, 0n);
      const f = ownershipFractions(holdings, scale);
      expect(sum(f.values()).toString()).toBe(total === 0n ? "0" : "1");
      if (total === 0n) continue;
      const unit = new Decimal(10).pow(-scale);
      for (const [k, q] of holdings) {
        const exact = new Decimal(q.toString()).div(total.toString());
        expect(f.get(k)?.minus(exact).abs().lt(unit)).toBe(true);
      }
    }
  });
});

describe("buildCapTable", () => {
  const plans: EquityPlanInput[] = [
    { id: "plan", shareClassId: "common", reserved: 1_000n },
  ];
  const ledger = [
    entry({
      type: "ISSUANCE",
      kind: "SHARE",
      toStakeholderId: "founder",
      shareClassId: "common",
      quantity: 8_000n,
    }),
    entry({
      type: "ISSUANCE",
      kind: "SHARE",
      toStakeholderId: "angel",
      shareClassId: "preferred",
      quantity: 1_000n,
    }),
    entry({
      type: "ISSUANCE",
      kind: "OPTION",
      toStakeholderId: "emp",
      equityPlanId: "plan",
      optionId: "o1",
      quantity: 400n,
    }),
    entry({
      type: "ISSUANCE",
      kind: "WARRANT",
      toStakeholderId: "bank",
      shareClassId: "preferred",
      quantity: 100n,
    }),
    entry({
      type: "ISSUANCE",
      kind: "SAFE",
      toStakeholderId: "safe-inv",
      safeId: "s1",
      amount: d("50000"),
    }),
  ];
  const snapshot = positionsAsOf(ledger, date("2025-12-31"), {
    equityPlans: plans,
  });
  const conversions: ConversionResult[] = [
    {
      instrumentId: "s1",
      stakeholderId: "safe-inv",
      conversionAmount: d("50000"),
      conversionPrice: d("100"),
      priceBasis: "CAP",
      shares: 500n,
      assumptions: ["SAFE s1 converts at cap."],
    },
  ];

  test("outstanding view counts issued shares only", () => {
    const t = buildCapTable(snapshot, { view: "OUTSTANDING", conversions });
    expect(t.total).toBe(9_000n);
    expect(t.availablePool).toBe(0n);
    expect(t.assumptions).toEqual([]);
    const founder = t.rows.find((r) => r.stakeholderId === "founder");
    expect(founder?.sharesByClass).toEqual({ common: 8_000n });
    expect(founder?.ownership.toString()).toBe("0.8888888889");
    const emp = t.rows.find((r) => r.stakeholderId === "emp");
    expect(emp).toMatchObject({ options: 400n, total: 0n });
    expect(emp?.ownership.toString()).toBe("0");
    expect(t.rows.find((r) => r.stakeholderId === "safe-inv")).toBeUndefined();
    expect(sum(t.rows.map((r) => r.ownership)).toString()).toBe("1");
  });

  test("fully-diluted view adds options, warrants, pool and as-converted", () => {
    const t = buildCapTable(snapshot, {
      view: "FULLY_DILUTED",
      conversions,
      ownershipScale: 6,
    });
    // 8000 + 1000 + 400 + 100 + 500 (as converted) + 600 pool
    expect(t.total).toBe(10_600n);
    expect(t.availablePool).toBe(600n);
    expect(t.rows.map((r) => r.stakeholderId)).toEqual([
      "founder",
      "angel",
      "safe-inv",
      "emp",
      "bank",
    ]);
    expect(
      t.rows.find((r) => r.stakeholderId === "safe-inv")
        ?.convertiblesAsConverted,
    ).toBe(500n);
    expect(t.assumptions).toEqual([
      "SAFE s1 converts at cap.",
      "Includes 600 unallocated pool shares.",
    ]);
    expect(
      sum([
        ...t.rows.map((r) => r.ownership),
        t.availablePoolOwnership,
      ]).toString(),
    ).toBe("1");
    expect(t.availablePoolOwnership.toString()).toBe("0.056604");
  });

  test("empty ledger", () => {
    const t = buildCapTable(positionsAsOf([], date("2025-01-01")), {
      view: "FULLY_DILUTED",
    });
    expect(t).toMatchObject({ rows: [], total: 0n, availablePool: 0n });
    expect(POOL_KEY).toBe("__available_pool__");
  });

  test("property: FD ownership (rows + pool) sums to exactly 100% for random ledgers", () => {
    const r = rng(42);
    for (let run = 0; run < 150; run++) {
      const holders = randInt(r, 1, 15);
      const reserved = BigInt(randInt(r, 0, 5_000_000));
      const entries = [];
      let granted = 0n;
      for (let i = 0; i < holders; i++) {
        entries.push(
          entry({
            type: "ISSUANCE",
            kind: "SHARE",
            toStakeholderId: `s${i}`,
            shareClassId: r() < 0.5 ? "common" : "pref",
            quantity: BigInt(randInt(r, 1, 10_000_000)),
          }),
        );
        const grant = BigInt(randInt(r, 0, 100_000));
        if (grant > 0n && granted + grant <= reserved) {
          granted += grant;
          entries.push(
            entry({
              type: "ISSUANCE",
              kind: "OPTION",
              toStakeholderId: `s${i}`,
              equityPlanId: "plan",
              optionId: `o${i}`,
              quantity: grant,
            }),
          );
        }
      }
      const snap = positionsAsOf(entries, date("2025-12-31"), {
        equityPlans: [{ id: "plan", shareClassId: "common", reserved }],
      });
      const conv: ConversionResult[] =
        r() < 0.5
          ? [
              {
                ...(conversions[0] as ConversionResult),
                stakeholderId: "s0",
                shares: BigInt(randInt(r, 0, 1_000_000)),
              },
            ]
          : [];
      for (const view of ["FULLY_DILUTED", "OUTSTANDING"] as const) {
        const t = buildCapTable(snap, {
          view,
          conversions: conv,
          ownershipScale: randInt(r, 2, 12),
        });
        expect(
          sum([
            ...t.rows.map((x) => x.ownership),
            t.availablePoolOwnership,
          ]).toString(),
        ).toBe("1");
      }
    }
  });
});
