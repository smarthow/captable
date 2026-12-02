import { Decimal } from "@/lib/captable/decimal";
import type { ValidationIssue } from "@/lib/jurisdictions/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const assertAuthorized = vi.fn();
const authorize = vi.fn();
class ForbiddenError extends Error {}
vi.mock("@/lib/rbac/authorize", () => ({
  assertAuthorized: (...a: unknown[]) => assertAuthorized(...a),
  authorize: (...a: unknown[]) => authorize(...a),
  ForbiddenError,
}));

class LedgerWriteError extends Error {
  constructor(public readonly issues: ValidationIssue[]) {
    super(issues[0]?.message ?? "Ledger validation failed");
  }
}
vi.mock("@/server/transactions/ledger-writer", () => ({ LedgerWriteError }));

const auditCreate = vi.fn();
vi.mock("@/server/audit", () => ({
  Audit: { create: (...a: unknown[]) => auditCreate(...a) },
}));

const postIssuance = vi.fn(async () => ({ shareId: "s", transactionId: "t" }));
const packValidate = vi.fn((): ValidationIssue[] => []);
vi.mock("./adapter", () => ({
  engine: {
    modelPricedRound: () => ({
      pricePerShare: new Decimal("1"),
      preMoneyFullyDilutedShares: 100n,
      poolIncrease: 0n,
      postMoneyAvailablePool: 0n,
      conversions: [],
      newInvestorShares: [
        {
          stakeholderId: "__unallocated_new_money__",
          shares: 50n,
          amount: new Decimal("50"),
        },
      ],
      postMoneyFullyDilutedShares: 150n,
      postMoneyValuation: new Decimal("150"),
      assumptions: [],
    }),
    ownershipFractions: (m: Map<string, bigint>) => {
      const total = [...m.values()].reduce((a, b) => a + b, 0n);
      return new Map(
        [...m].map(([k, v]) => [
          k,
          new Decimal(v.toString()).div(total.toString()),
        ]),
      );
    },
  },
  loadSettings: async () => ({
    jurisdictionCode: "TEST",
    entityType: "CORPORATION",
    functionalCurrency: "USD",
    locale: "en-US",
    pack: { code: "TEST", validate: packValidate },
  }),
  loadPackContext: async () => ({ shareClasses: [] }),
  loadPreRoundCapitalization: async () => ({
    asOf: new Date(),
    currency: "USD",
    holders: [{ stakeholderId: "f", label: "Founder", shares: 100n }],
    availablePool: 0n,
    convertibles: [],
    stakeholderNames: {},
    assumptions: [],
  }),
  postIssuance: (...a: unknown[]) => postIssuance(...(a as [])),
}));

const {
  recordRound,
  saveScenario,
  deleteScenario,
  previewRound,
  FundraiseError,
} = await import("./service");

function fakeDb() {
  const db = {
    shareClass: { findFirst: vi.fn(async () => ({ id: "sc" })) },
    stakeholder: {
      count: vi.fn(
        async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.length,
      ),
    },
    fundingRound: {
      create: vi.fn(async () => ({ id: "round-1" })),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    investment: { create: vi.fn(async () => ({ id: "inv-1" })) },
    bucket: { findFirst: vi.fn(async () => ({ id: "b1" })) },
    document: { create: vi.fn() },
  };
  // Added after the literal so `db` has a type before it is referenced.
  return Object.assign(db, {
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  });
}

const round = {
  name: "Seed",
  roundType: "SEED" as const,
  shareClassId: "sc",
  closingDate: new Date("2026-12-01"),
  pricePerShare: "2",
  preMoneyValuation: "8000000",
  investors: [
    { stakeholderId: "a", originalAmount: "1000", originalCurrency: "USD" },
    {
      stakeholderId: "b",
      originalAmount: "5000",
      originalCurrency: "BRL",
      fxRate: "0.2",
      fxDate: new Date("2026-11-30"),
    },
  ],
  documents: [{ name: "spa.pdf", bucketId: "b1" }],
};

let db: ReturnType<typeof fakeDb>;
const deps = () => ({
  // biome-ignore lint/suspicious/noExplicitAny: test double for the Prisma client
  db: db as any,
  actor: { type: "user" as const, userId: "u1" },
  companyId: "co",
  request: { requestIp: "127.0.0.1", userAgent: "vitest", actorName: "Tester" },
});

beforeEach(() => {
  vi.clearAllMocks();
  db = fakeDb();
  assertAuthorized.mockResolvedValue({ memberId: "m1" });
  packValidate.mockReturnValue([]);
});

describe("recordRound", () => {
  it("authorizes, writes round + investments + ledger + documents + audit", async () => {
    const res = await recordRound(deps(), round);

    expect(res.roundId).toBe("round-1");
    expect(assertAuthorized).toHaveBeenCalledWith(
      { type: "user", userId: "u1" },
      "fundraise",
      "create",
      "co",
      { tx: db },
    );
    expect(db.fundingRound.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "CLOSED",
          pricePerShare: "2",
          newMoney: "2000",
          preMoneyValuation: "8000000",
          closingDate: round.closingDate,
          currency: "USD",
        }),
      }),
    );
    // BRL investment keeps the original amount and rate.
    expect(db.investment.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          amount: "1000",
          currency: "USD",
          originalAmount: "5000",
          originalCurrency: "BRL",
          fxRate: "0.2",
          shares: 500n,
        }),
      }),
    );
    expect(postIssuance).toHaveBeenCalledTimes(2);
    expect(postIssuance).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        investmentId: "inv-1",
        actor: {
          userId: "u1",
          requestIp: "127.0.0.1",
          userAgent: "vitest",
        },
        proposal: expect.objectContaining({
          toStakeholderId: "b",
          type: "ISSUANCE",
          quantity: 500n,
          fundingRoundId: "round-1",
        }),
      }),
    );
    expect(db.document.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fundingRoundId: "round-1",
        uploaderId: "m1",
      }),
    });
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "fundingRound.recorded",
        companyId: "co",
        target: expect.arrayContaining([
          { type: "fundingRound", id: "round-1" },
        ]),
      }),
      db,
    );
  });

  it("refuses to write when the pack returns an error", async () => {
    packValidate.mockReturnValue([
      {
        code: "core.authorized_exceeded",
        severity: "error",
        message: "Exceeds authorized shares.",
      },
    ]);
    await expect(recordRound(deps(), round)).rejects.toMatchObject({
      code: "BLOCKING_ISSUES",
    });
    expect(db.fundingRound.create).not.toHaveBeenCalled();
    expect(postIssuance).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("refuses an investor whose amount buys no whole share", async () => {
    await expect(
      recordRound(deps(), {
        ...round,
        investors: [
          { stakeholderId: "a", originalAmount: "1", originalCurrency: "USD" },
        ],
      }),
    ).rejects.toMatchObject({
      code: "BLOCKING_ISSUES",
      issues: [expect.objectContaining({ code: "fundraise.zero_shares" })],
    });
    expect(db.fundingRound.create).not.toHaveBeenCalled();
    expect(postIssuance).not.toHaveBeenCalled();
  });

  it("validates the whole round with the jurisdiction pack", async () => {
    await recordRound(deps(), round);
    expect(packValidate).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: {
          type: "round",
          round: expect.objectContaining({
            shareClassId: "sc",
            issuances: [{ shareClassId: "sc", quantity: 1000n }],
          }),
        },
      }),
    );
  });

  it("records with warnings (non-blocking) and returns them", async () => {
    packValidate.mockReturnValue([
      {
        code: "us-de.preferred_requires_charter",
        severity: "warning",
        message: "Amended and restated charter needed.",
      },
    ]);
    const res = await recordRound(deps(), round);
    expect(res.issues.map((i) => i.code)).toEqual([
      "us-de.preferred_requires_charter",
    ]);
  });

  it("maps ledger writer rejections to blocking issues", async () => {
    postIssuance.mockRejectedValueOnce(
      new LedgerWriteError([
        {
          code: "core.authorized_exceeded",
          severity: "error",
          message: "Exceeds authorized shares.",
        },
      ]),
    );
    await expect(recordRound(deps(), round)).rejects.toMatchObject({
      code: "BLOCKING_ISSUES",
      issues: [expect.objectContaining({ code: "core.authorized_exceeded" })],
    });
  });

  it("propagates authorization failures without writing", async () => {
    assertAuthorized.mockRejectedValue(new ForbiddenError("nope"));
    await expect(recordRound(deps(), round)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(db.fundingRound.create).not.toHaveBeenCalled();
  });

  it("rejects investors from another company", async () => {
    db.stakeholder.count.mockResolvedValue(1);
    await expect(recordRound(deps(), round)).rejects.toBeInstanceOf(
      FundraiseError,
    );
  });
});

describe("previewRound", () => {
  it("needs only read access and writes nothing", async () => {
    const res = await previewRound(deps(), round);
    expect(assertAuthorized).toHaveBeenCalledWith(
      expect.anything(),
      "fundraise",
      "read",
      "co",
      expect.anything(),
    );
    expect(res.totalShares).toBe("1000");
    expect(res.issuances[1]).toMatchObject({
      originalCurrency: "BRL",
      amount: "1000",
    });
    expect(db.fundingRound.create).not.toHaveBeenCalled();
  });
});

describe("scenarios", () => {
  it("saves a SCENARIO with a model snapshot and audits it, issuing nothing", async () => {
    await saveScenario(deps(), {
      name: "Seed at 100 pre",
      roundType: "SEED",
      model: {
        preMoneyValuation: "100",
        newMoney: "50",
        targetPostPoolPct: "0",
        convertOutstanding: true,
        investors: [],
      },
    });
    expect(db.fundingRound.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "SCENARIO",
          pricePerShare: "1",
          newMoney: "50",
          preMoneyValuation: "100",
          scenario: expect.objectContaining({
            output: expect.objectContaining({ postMoneyValuation: "150" }),
          }),
        }),
      }),
    );
    expect(postIssuance).not.toHaveBeenCalled();
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fundingRound.scenario-saved" }),
      db,
    );
  });

  it("only deletes scenarios", async () => {
    db.fundingRound.findFirst.mockResolvedValue({
      status: "CLOSED",
      name: "Seed",
    });
    await expect(deleteScenario(deps(), "r1")).rejects.toMatchObject({
      code: "NOT_A_SCENARIO",
    });
    expect(db.fundingRound.delete).not.toHaveBeenCalled();

    db.fundingRound.findFirst.mockResolvedValue({
      status: "SCENARIO",
      name: "S",
    });
    await deleteScenario(deps(), "r1");
    expect(db.fundingRound.delete).toHaveBeenCalledWith({
      where: { id: "r1" },
    });
    expect(assertAuthorized).toHaveBeenLastCalledWith(
      expect.anything(),
      "fundraise",
      "delete",
      "co",
      expect.anything(),
    );
  });
});
