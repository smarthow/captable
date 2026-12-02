import { Decimal } from "@/lib/captable/decimal";
import type { ProFormaRoundResult } from "@/lib/captable/types";
import type {
  PackCompanyContext,
  ValidationIssue,
} from "@/lib/jurisdictions/types";
import { describe, expect, it, vi } from "vitest";
import { buildIssuancePlan } from "./issuance-plan";
import {
  type PreRoundCapitalization,
  ProFormaInputError,
  UNALLOCATED_INVESTOR_ID,
  toProFormaInput,
  toProFormaView,
} from "./pro-forma";
import {
  buildIssuanceProposals,
  buildRoundDraft,
  collectRoundIssues,
  hasBlockingIssues,
  issuancePlanIssues,
} from "./round-validation";
import { ZodModelRoundSchema } from "./schema";

const closingDate = new Date("2026-12-01T00:00:00Z");

const plan = buildIssuancePlan(
  {
    pricePerShare: "2",
    investors: [
      {
        stakeholderId: "inv-a",
        originalAmount: "1000",
        originalCurrency: "USD",
      },
      {
        stakeholderId: "inv-b",
        originalAmount: "500",
        originalCurrency: "USD",
      },
    ],
  },
  "USD",
);

const context: PackCompanyContext = {
  companyId: "co",
  asOf: closingDate,
  jurisdictionCode: "TEST",
  entityType: "CORPORATION",
  functionalCurrency: "USD",
  poolReserved: 0n,
  shareClasses: [
    {
      id: "pref",
      name: "Series Seed Preferred",
      kind: "PREFERRED",
      authorizedShares: 600n,
      issued: 0n,
      reserved: 0n,
      parValue: new Decimal("0.00001"),
    },
  ],
};

describe("buildIssuanceProposals", () => {
  it("maps the plan into POSTED ISSUANCE entries for the round class", () => {
    const proposals = buildIssuanceProposals(plan, {
      shareClassId: "pref",
      closingDate,
      fundingRoundId: "round-1",
    });
    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toMatchObject({
      type: "ISSUANCE",
      kind: "SHARE",
      status: "POSTED",
      quantity: 500n,
      currency: "USD",
      toStakeholderId: "inv-a",
      shareClassId: "pref",
      fundingRoundId: "round-1",
      effectiveDate: closingDate,
    });
    expect(proposals[0]?.amount?.toFixed()).toBe("1000");
    expect(proposals[1]?.quantity).toBe(250n);
  });
});

describe("collectRoundIssues", () => {
  const round = buildRoundDraft(plan, "pref");

  it("sends the round draft (total shares per class) to the pack", () => {
    expect(round.issuances).toEqual([{ shareClassId: "pref", quantity: 750n }]);
    expect(round.pricePerShare?.toFixed()).toBe("2");

    const validate = vi.fn((): ValidationIssue[] => [
      {
        code: "test.preferred_requires_charter",
        severity: "warning",
        message: "Preferred class requires an amended charter.",
        shareClassId: "pref",
      },
      {
        code: "core.authorized_exceeded",
        severity: "error",
        message: "Issuing 750 shares exceeds the 600 authorized.",
        shareClassId: "pref",
      },
      {
        code: "test.preferred_requires_charter",
        severity: "warning",
        message: "Preferred class requires an amended charter.",
        shareClassId: "pref",
      },
    ]);

    const issues = collectRoundIssues({
      pack: { code: "TEST", validate },
      context,
      round,
    });

    expect(validate).toHaveBeenCalledWith({
      ...context,
      subject: { type: "round", round },
    });
    // Duplicates collapse; errors sort first.
    expect(issues.map((i) => i.code)).toEqual([
      "core.authorized_exceeded",
      "test.preferred_requires_charter",
    ]);
    expect(issues[0]?.jurisdictionCode).toBe("TEST");
    expect(hasBlockingIssues(issues)).toBe(true);
  });

  it("returns no issues for a clean round", () => {
    const issues = collectRoundIssues({
      pack: { code: "TEST", validate: () => [] },
      context,
      round,
    });
    expect(issues).toEqual([]);
    expect(hasBlockingIssues(issues)).toBe(false);
  });
});

describe("issuancePlanIssues", () => {
  it("blocks an investor whose amount buys no whole share", () => {
    const p = buildIssuancePlan(
      {
        pricePerShare: "1.00",
        investors: [
          {
            stakeholderId: "a",
            originalAmount: "0.50",
            originalCurrency: "USD",
          },
          { stakeholderId: "b", originalAmount: "10", originalCurrency: "USD" },
        ],
      },
      "USD",
    );
    const issues = issuancePlanIssues(p);
    expect(issues).toEqual([
      expect.objectContaining({
        code: "fundraise.zero_shares",
        severity: "error",
        field: "investors.0.originalAmount",
        params: expect.objectContaining({ stakeholderId: "a", amount: "0.5" }),
      }),
    ]);

    // Merged with pack issues, it blocks the round even when the pack is clean.
    const all = collectRoundIssues({
      pack: { code: "TEST", validate: () => [] },
      context,
      round: buildRoundDraft(p, "pref"),
      extraIssues: issues,
    });
    expect(all.map((i) => i.code)).toEqual(["fundraise.zero_shares"]);
    expect(all[0]?.jurisdictionCode).toBeUndefined();
    expect(hasBlockingIssues(all)).toBe(true);
  });

  it("warns when a share override is worth more than the amount paid", () => {
    const p = buildIssuancePlan(
      {
        pricePerShare: "2",
        investors: [
          {
            stakeholderId: "a",
            originalAmount: "100",
            originalCurrency: "USD",
            shares: "60",
          },
        ],
      },
      "USD",
    );
    const issues = issuancePlanIssues(p);
    expect(issues.map((i) => [i.code, i.severity])).toEqual([
      ["fundraise.shares_exceed_amount", "warning"],
    ]);
    expect(hasBlockingIssues(issues)).toBe(false);
  });

  it("has no issues for a normal plan", () => {
    expect(issuancePlanIssues(plan)).toEqual([]);
  });
});

/** Proportional split with largest remainder (engine stand-in for tests). */
function ownershipFractions(holdings: ReadonlyMap<string, bigint>, scale = 4) {
  const total = [...holdings.values()].reduce((a, b) => a + b, 0n);
  const unit = 10n ** BigInt(scale);
  const raw = [...holdings].map(([k, v]) => {
    const scaled = v * unit;
    return { k, q: scaled / total, r: scaled % total };
  });
  let left = unit - raw.reduce((a, x) => a + x.q, 0n);
  for (const x of [...raw].sort((a, b) => (b.r > a.r ? 1 : -1))) {
    if (left <= 0n) break;
    x.q += 1n;
    left -= 1n;
  }
  return new Map(
    raw.map((x) => [x.k, new Decimal(x.q.toString()).div(unit.toString())]),
  );
}

const cap: PreRoundCapitalization = {
  asOf: closingDate,
  currency: "USD",
  holders: [
    { stakeholderId: "f1", label: "Founder One", shares: 6_000_000n },
    { stakeholderId: "f2", label: "Founder Two", shares: 3_000_000n },
  ],
  availablePool: 1_000_000n,
  convertibles: [
    {
      id: "safe-1",
      stakeholderId: "angel",
      method: "POST_MONEY_SAFE",
      principal: new Decimal("500000"),
      currency: "USD",
      issueDate: new Date("2026-01-01"),
      valuationCap: new Decimal("5000000"),
    },
  ],
  stakeholderNames: { angel: "Angel Investor", lead: "Lead Fund" },
};

describe("toProFormaInput", () => {
  it("maps model + capitalization, adding unallocated new money", () => {
    const model = ZodModelRoundSchema.parse({
      preMoneyValuation: "8000000",
      newMoney: "2000000",
      targetPostPoolPct: "0.1",
      investors: [
        { stakeholderId: "lead", label: "Lead Fund", amount: "1500000" },
      ],
    });
    const input = toProFormaInput(model, cap);
    expect(input.existingSharesAndGrants).toBe(9_000_000n);
    expect(input.existingAvailablePool).toBe(1_000_000n);
    expect(input.existingHoldings).toEqual([
      { stakeholderId: "f1", shares: 6_000_000n },
      { stakeholderId: "f2", shares: 3_000_000n },
    ]);
    expect(input.targetPoolPct?.toFixed()).toBe("0.1");
    expect(input.convertibles).toHaveLength(1);
    expect(
      input.investments.map((i) => [i.stakeholderId, i.amount.toFixed()]),
    ).toEqual([
      ["lead", "1500000"],
      [UNALLOCATED_INVESTOR_ID, "500000"],
    ]);
  });

  it("keeps the current pool when target is 0 and can skip conversions", () => {
    const model = ZodModelRoundSchema.parse({
      preMoneyValuation: "8000000",
      newMoney: "2000000",
      convertOutstanding: false,
    });
    const input = toProFormaInput(model, cap);
    expect(input.targetPoolPct).toBeNull();
    expect(input.convertibles).toEqual([]);
  });

  it("rejects the same investor twice (schema and mapper)", () => {
    const input = {
      preMoneyValuation: "8000000",
      newMoney: "2000000",
      investors: [
        { stakeholderId: "lead", label: "Lead Fund", amount: "1000000" },
        { stakeholderId: "lead", label: "Lead Fund", amount: "500000" },
      ],
    };
    const parsed = ZodModelRoundSchema.safeParse(input);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path).toEqual([
        "investors",
        1,
        "stakeholderId",
      ]);
    }
    // Callers that bypass the schema still get a typed error.
    expect(() =>
      toProFormaInput(
        { ...input, targetPostPoolPct: "0", convertOutstanding: true },
        cap,
      ),
    ).toThrow(ProFormaInputError);
    // New investors without an id are distinct even with the same label.
    expect(
      ZodModelRoundSchema.safeParse({
        ...input,
        investors: [
          { label: "Angel", amount: "1" },
          { label: "Angel", amount: "1" },
        ],
      }).success,
    ).toBe(true);
  });

  it("rejects allocations above the new money", () => {
    const model = ZodModelRoundSchema.parse({
      preMoneyValuation: "8000000",
      newMoney: "1000",
      investors: [{ label: "X", amount: "1001" }],
    });
    expect(() => toProFormaInput(model, cap)).toThrow(ProFormaInputError);
  });
});

describe("toProFormaView", () => {
  it("builds rows whose ownership sums to exactly 100% pre and post", () => {
    const model = ZodModelRoundSchema.parse({
      preMoneyValuation: "8000000",
      newMoney: "2000000",
      targetPostPoolPct: "0.1",
      investors: [
        { stakeholderId: "lead", label: "Lead Fund", amount: "2000000" },
      ],
    });
    const result: ProFormaRoundResult = {
      pricePerShare: new Decimal("0.6667"),
      preMoneyFullyDilutedShares: 12_000_000n,
      poolIncrease: 500_000n,
      postMoneyAvailablePool: 1_500_000n,
      conversions: [
        {
          instrumentId: "safe-1",
          stakeholderId: "angel",
          conversionAmount: new Decimal("500000"),
          conversionPrice: new Decimal("0.4166"),
          priceBasis: "CAP",
          shares: 1_200_192n,
          assumptions: ["SAFE converts at the cap price."],
        },
      ],
      newInvestorShares: [
        {
          stakeholderId: "lead",
          shares: 2_999_850n,
          amount: new Decimal("2000000"),
        },
      ],
      postMoneyFullyDilutedShares: 14_700_042n,
      postMoneyValuation: new Decimal("10000000"),
      assumptions: ["Pool shuffled into the pre-money."],
    };

    const view = toProFormaView({ model, cap, result, ownershipFractions });

    expect(view.rows.map((r) => r.kind)).toEqual([
      "existing",
      "existing",
      "pool",
      "converted",
      "new-investor",
    ]);
    expect(view.rows.find((r) => r.kind === "converted")?.label).toBe(
      "Angel Investor (cap price)",
    );
    expect(view.preRoundFullyDiluted).toBe("10000000");
    expect(view.postRoundFullyDiluted).toBe("14700042");
    expect(view.postRoundFullyDiluted).toBe(
      result.postMoneyFullyDilutedShares.toString(),
    );
    const sumPct = (k: "prePct" | "postPct") =>
      view.rows.reduce((s, r) => s.add(r[k]), new Decimal(0)).toFixed();
    expect(sumPct("prePct")).toBe("1");
    expect(sumPct("postPct")).toBe("1");
    expect(view.unallocatedNewMoney).toBe("0");
    expect(view.poolTopUpShares).toBe("500000");
    expect(view.newMoneyShares).toBe("2999850");
    expect(view.conversionShares).toBe("1200192");
    expect(view.assumptions).toEqual([
      "Pool shuffled into the pre-money.",
      "SAFE converts at the cap price.",
    ]);
  });
});
