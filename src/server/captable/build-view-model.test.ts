import {
  type BuildCapTableOptions,
  type CapTable,
  type CapTableRow,
  type PositionsSnapshot,
  type ProFormaRoundInput,
  type ProFormaRoundResult,
  availableAuthorized,
  checkAuthorizedShares,
  shareClassStatesAsOf,
} from "@/lib/captable";
import { Decimal } from "@/lib/captable/decimal";
import type { ValidationIssue } from "@/lib/jurisdictions";
import { describe, expect, test, vi } from "vitest";
import {
  type CapTableEngine,
  type CapTableInputs,
  buildCapTableViewModel,
} from "./build-view-model";

/** First element of a fixture array; fails loudly instead of using `!`. */
const firstOf = <T>(items: readonly T[]): T => {
  const [item] = items;
  if (item === undefined) throw new Error("fixture is missing an element");
  return item;
};

const D = (value: string | number) => new Decimal(value);

const inputs = (overrides: Partial<CapTableInputs> = {}): CapTableInputs => ({
  companyId: "company_1",
  asOf: "2026-11-30",
  mode: "fully-diluted",
  settings: {
    jurisdictionCode: "GENERIC",
    functionalCurrency: "USD",
    locale: "en-US",
  },
  ledger: [],
  equityPlans: [{ id: "plan_1", shareClassId: "cs", reserved: 1_000_000n }],
  shareClasses: [
    {
      id: "cs",
      name: "Common",
      kind: "COMMON",
      authorizedShares: 10_000_000n,
      parValue: D("0.00001"),
    },
  ],
  stakeholders: [
    { id: "sh_a", name: "Ada Placeholder", relationship: "FOUNDER" },
    { id: "sh_b", name: "Bo Example", relationship: "FOUNDER" },
    { id: "sh_s", name: "Angel Testperson", relationship: "INVESTOR" },
  ],
  instruments: [
    {
      id: "safe_1",
      publicId: "SAFE-01",
      method: "POST_MONEY_SAFE",
      templateCode: "POST_MONEY_SAFE",
      label: "Post-money SAFE",
      stakeholderId: "sh_s",
      holderName: "Angel Testperson",
      currency: "USD",
      issueDate: new Date("2026-01-15T00:00:00Z"),
      valuationCap: D("8000000"),
      discountRate: D("0.2"),
      interestRate: null,
      maturityDate: null,
    },
  ],
  scenario: null,
  ...overrides,
});

const snapshot: PositionsSnapshot = {
  asOf: new Date("2026-11-30T23:59:59.999Z"),
  positions: [
    {
      stakeholderId: "sh_a",
      kind: "SHARE",
      securityId: "share_a",
      shareClassId: "cs",
      equityPlanId: null,
      quantity: 6_000_000n,
      principal: null,
      currency: "USD",
    },
    {
      stakeholderId: "sh_b",
      kind: "SHARE",
      securityId: "share_b",
      shareClassId: "cs",
      equityPlanId: null,
      quantity: 2_000_000n,
      principal: null,
      currency: "USD",
    },
    {
      stakeholderId: "sh_s",
      kind: "SAFE",
      securityId: "safe_1",
      shareClassId: null,
      equityPlanId: null,
      quantity: 0n,
      principal: D("400000"),
      currency: "USD",
    },
  ],
  pools: [
    {
      equityPlanId: "plan_1",
      shareClassId: "cs",
      reserved: 1_000_000n,
      granted: 0n,
      exercised: 0n,
      retired: 0n,
      returned: 0n,
      available: 1_000_000n,
    },
  ],
  investedByStakeholder: { sh_a: D("60"), sh_b: D("20") },
};

const conversion = {
  instrumentId: "safe_1",
  stakeholderId: "sh_s",
  conversionAmount: D("400000"),
  conversionPrice: D("0.8"),
  priceBasis: "CAP" as const,
  shares: 500_000n,
  postMoneyOwnership: D("0.0526315789"),
  assumptions: ["Post-money SAFE converts at the cap price"],
};

const row = (
  stakeholderId: string,
  shares: bigint,
  convertibles: bigint,
  ownership: string,
): CapTableRow => ({
  stakeholderId,
  sharesByClass: shares > 0n ? { cs: shares } : ({} as Record<string, bigint>),
  options: 0n,
  warrants: 0n,
  convertiblesAsConverted: convertibles,
  total: shares + convertibles,
  ownership: D(ownership),
  invested: D(
    stakeholderId === "sh_a" ? "60" : stakeholderId === "sh_b" ? "20" : "0",
  ),
});

const fakeBuildCapTable = (
  _snapshot: PositionsSnapshot,
  options: BuildCapTableOptions,
): CapTable => {
  if (options.view === "OUTSTANDING") {
    return {
      view: "OUTSTANDING",
      asOf: snapshot.asOf,
      rows: [
        row("sh_b", 2_000_000n, 0n, "0.25"),
        row("sh_a", 6_000_000n, 0n, "0.75"),
      ],
      availablePool: 0n,
      availablePoolOwnership: D(0),
      total: 8_000_000n,
      totalInvested: D("85"),
      assumptions: [],
    };
  }
  const converted = options.conversions?.length ? 500_000n : 0n;
  return {
    view: "FULLY_DILUTED",
    asOf: snapshot.asOf,
    rows: [
      row("sh_a", 6_000_000n, 0n, converted ? "0.6315789474" : "0.6666666667"),
      row("sh_b", 2_000_000n, 0n, converted ? "0.2105263158" : "0.2222222222"),
      row("sh_s", 0n, converted, converted ? "0.0526315789" : "0"),
    ],
    availablePool: 1_000_000n,
    availablePoolOwnership: D(converted ? "0.1052631579" : "0.1111111111"),
    total: 9_000_000n + converted,
    totalInvested: D("85"),
    assumptions: converted
      ? ["Convertibles as-converted at the modelled round"]
      : [],
  };
};

const makeEngine = (overrides: Partial<CapTableEngine> = {}) => ({
  positionsAsOf: vi.fn(() => snapshot),
  buildCapTable: vi.fn(fakeBuildCapTable),
  modelPricedRound: vi.fn(
    (_input: ProFormaRoundInput): ProFormaRoundResult => ({
      pricePerShare: D("0.8"),
      preMoneyFullyDilutedShares: 9_000_000n,
      poolIncrease: 0n,
      postMoneyAvailablePool: 1_000_000n,
      conversions: [conversion],
      newInvestorShares: [],
      postMoneyFullyDilutedShares: 9_500_000n,
      postMoneyValuation: D("8000000"),
      assumptions: ["Pool shuffle: none"],
    }),
  ),
  checkAuthorizedShares,
  availableAuthorized,
  shareClassStatesAsOf,
  ...overrides,
});

const genericPack = {};

describe("buildCapTableViewModel", () => {
  test("replays the ledger up to the end of the as-of day", () => {
    const engine = makeEngine();
    buildCapTableViewModel(inputs(), engine, genericPack);

    expect(engine.positionsAsOf).toHaveBeenCalledWith(
      [],
      new Date("2026-11-30T23:59:59.999Z"),
      {
        equityPlans: inputs().equityPlans,
        functionalCurrency: inputs().settings.functionalCurrency,
      },
    );
  });

  test("fully-diluted view includes convertibles as-converted and the pool", () => {
    const engine = makeEngine();
    const view = buildCapTableViewModel(inputs(), engine, genericPack);

    expect(engine.modelPricedRound).toHaveBeenCalledWith(
      expect.objectContaining({
        preMoneyValuation: D("8000000"),
        investments: [],
        existingSharesAndGrants: 8_000_000n,
        existingAvailablePool: 1_000_000n,
      }),
    );
    expect(engine.buildCapTable).toHaveBeenLastCalledWith(snapshot, {
      view: "FULLY_DILUTED",
      conversions: [conversion],
    });
    expect(
      view.rows.map((r) => [r.name, r.total, r.convertibles, r.ownership]),
    ).toEqual([
      ["Ada Placeholder", "6000000", "0", "0.6315789474"],
      ["Bo Example", "2000000", "0", "0.2105263158"],
      ["Angel Testperson", "500000", "500000", "0.0526315789"],
    ]);
    expect(view.pool).toEqual({
      available: "1000000",
      ownership: "0.1052631579",
    });
    expect(view.totals).toMatchObject({
      sharesByClass: { cs: "8000000" },
      convertibles: "500000",
      total: "9500000",
      ownership: "1",
      // All-time engine total: includes a holder who has fully exited.
      invested: { amount: "85", currency: "USD" },
    });
    expect(view.rows.map((r) => r.invested?.amount)).toEqual(["60", "20", "0"]);
    expect(view.convertibles.includedInFullyDiluted).toBe(true);
  });

  test("convertibles section exposes terms and every assumption", () => {
    const view = buildCapTableViewModel(inputs(), makeEngine(), genericPack);
    const [safe] = view.convertibles.rows;

    expect(safe).toMatchObject({
      publicId: "SAFE-01",
      instrument: "POST_MONEY_SAFE",
      instrumentLabel: "Post-money SAFE",
      principal: { amount: "400000", currency: "USD" },
      conversionPrice: { amount: "0.8", currency: "USD" },
      conversionMethod: "Valuation cap",
      asConvertedShares: "500000",
      ownership: "0.0526315789",
    });
    expect(safe?.assumptions).toEqual([
      {
        key: "valuationCap",
        label: "Valuation cap",
        type: "money",
        value: { amount: "8000000", currency: "USD" },
      },
      { key: "discountRate", label: "Discount", type: "percent", value: "0.2" },
      {
        key: "engine-safe_1-0",
        label: "Engine note",
        type: "text",
        value: "Post-money SAFE converts at the cap price",
      },
    ]);
    expect(view.convertibles.assumptions.map((a) => a.key)).toEqual([
      "scenario",
      "roundPrice",
      "conversionDate",
      "accruedInterest",
      "round-0",
      "captable-0",
    ]);
    expect(view.convertibles.assumptions[0]).toMatchObject({
      value: expect.stringContaining("lowest valuation cap (8000000 USD)"),
    });
    expect(view.convertibles.totals).toEqual({
      principal: { amount: "400000", currency: "USD" },
      principalByCurrency: { USD: "400000" },
      principalInOtherCurrencies: false,
      asConvertedShares: "500000",
    });
  });

  test("outstanding view excludes conversions and the pool but still lists convertibles", () => {
    const engine = makeEngine();
    const view = buildCapTableViewModel(
      inputs({ mode: "outstanding" }),
      engine,
      genericPack,
    );

    expect(engine.buildCapTable).toHaveBeenLastCalledWith(snapshot, {
      view: "OUTSTANDING",
      conversions: undefined,
    });
    expect(view.rows.map((r) => r.name)).toEqual([
      "Ada Placeholder",
      "Bo Example",
    ]);
    expect(view.pool).toBeNull();
    expect(view.convertibles.includedInFullyDiluted).toBe(false);
    expect(view.convertibles.rows[0]?.asConvertedShares).toBe("500000");
  });

  test("a saved round scenario takes precedence over valuation caps", () => {
    const engine = makeEngine();
    const view = buildCapTableViewModel(
      inputs({
        scenario: {
          name: "Series A draft",
          preMoneyValuation: D("20000000"),
          newMoney: D("5000000"),
        },
      }),
      engine,
      genericPack,
    );

    expect(engine.modelPricedRound).toHaveBeenCalledWith(
      expect.objectContaining({
        preMoneyValuation: D("20000000"),
        investments: [
          { stakeholderId: "__scenario_new_money__", amount: D("5000000") },
        ],
      }),
    );
    expect(view.convertibles.assumptions[0]).toMatchObject({
      type: "text",
      value:
        'Saved round "Series A draft": pre-money 20000000 USD, new money 5000000 USD; pool unchanged',
    });
  });

  test("without a cap or scenario, instruments are listed but not converted", () => {
    const engine = makeEngine();
    const safe = firstOf(inputs().instruments);
    const view = buildCapTableViewModel(
      inputs({ instruments: [{ ...safe, valuationCap: null }] }),
      engine,
      genericPack,
    );

    expect(engine.modelPricedRound).not.toHaveBeenCalled();
    expect(view.convertibles.rows[0]).toMatchObject({
      asConvertedShares: null,
      conversionPrice: null,
      conversionMethod: "Not converted",
    });
    expect(view.convertibles.includedInFullyDiluted).toBe(false);
    expect(view.convertibles.assumptions[0]).toMatchObject({
      value: expect.stringContaining("conversion cannot be estimated"),
    });
  });

  test("engine conversion failures surface as an info warning", () => {
    const view = buildCapTableViewModel(
      inputs(),
      makeEngine({
        modelPricedRound: vi.fn(() => {
          throw new Error("price must be positive");
        }),
      }),
      genericPack,
    );

    expect(view.warnings).toContainEqual({
      code: "captable.conversion_unavailable",
      severity: "info",
      message:
        "Convertibles could not be converted pro forma: price must be positive",
    });
    expect(view.convertibles.rows[0]?.asConvertedShares).toBeNull();
  });

  test("authorized-share usage and warnings come from the engine + pack", () => {
    const tight = inputs({
      shareClasses: [
        { ...firstOf(inputs().shareClasses), authorizedShares: 8_500_000n },
      ],
    });
    const over = buildCapTableViewModel(tight, makeEngine(), genericPack);

    expect(over.shareClasses[0]).toMatchObject({
      authorized: "8500000",
      issued: "8000000",
      reserved: "1000000",
      available: "0",
      usage: "over-limit",
    });
    expect(over.warnings[0]).toMatchObject({
      code: "core.authorized_exceeded",
      severity: "error",
      shareClassId: "cs",
    });

    const nearPack = {
      ...genericPack,
      checkAuthorizedShares: (
        _input: unknown,
        core: readonly ValidationIssue[],
      ): ValidationIssue[] => [
        ...core,
        {
          code: "test.near_limit",
          severity: "warning",
          message: "Common is 90% used.",
          shareClassId: "cs",
        },
      ],
    };
    const near = buildCapTableViewModel(inputs(), makeEngine(), nearPack);
    expect(near.shareClasses[0]).toMatchObject({
      available: "1000000",
      usage: "near-limit",
    });
    expect(near.warnings[0]).toMatchObject({
      code: "test.near_limit",
      message: "Common is 90% used.",
    });
  });

  test("serializes tiny decimals without exponent notation", () => {
    const engine = makeEngine({
      buildCapTable: vi.fn((s: PositionsSnapshot, o: BuildCapTableOptions) => ({
        ...fakeBuildCapTable(s, o),
        availablePoolOwnership: D("1e-12"),
      })),
    });
    const view = buildCapTableViewModel(inputs(), engine, genericPack);

    expect(view.pool?.ownership).toBe("0.000000000001");
  });

  test("an empty ledger with no instruments is empty", () => {
    const view = buildCapTableViewModel(
      inputs({ instruments: [] }),
      makeEngine({
        positionsAsOf: vi.fn(() => ({
          ...snapshot,
          positions: [],
          pools: [],
          investedByStakeholder: {},
        })),
        buildCapTable: vi.fn(() => ({
          view: "FULLY_DILUTED" as const,
          asOf: snapshot.asOf,
          rows: [],
          availablePool: 0n,
          availablePoolOwnership: D(0),
          total: 0n,
          totalInvested: D(0),
          assumptions: [],
        })),
      }),
      genericPack,
    );

    expect(view.isEmpty).toBe(true);
    expect(view.totals.ownership).toBe("0");
    expect(view.convertibles.assumptions).toEqual([]);
  });
});
