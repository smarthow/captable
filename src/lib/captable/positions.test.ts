import { describe, expect, test } from "vitest";
import { LedgerIntegrityError } from "./ledger";
import { outstandingPrincipal, positionsAsOf } from "./positions";
import { d, date, entry } from "./test-utils";
import type { EquityPlanInput } from "./types";

const plan: EquityPlanInput = {
  id: "plan",
  shareClassId: "common",
  reserved: 1_000n,
};

const qty = (
  snapshot: ReturnType<typeof positionsAsOf>,
  holder: string,
  kind = "SHARE",
) =>
  snapshot.positions
    .filter((p) => p.stakeholderId === holder && p.kind === kind)
    .reduce((s, p) => s + p.quantity, 0n);

describe("positionsAsOf", () => {
  test("issuance, transfer and as-of dates", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "common",
        shareId: "cs1",
        quantity: 1_000n,
        effectiveDate: date("2025-01-01"),
      }),
      entry({
        type: "TRANSFER",
        kind: "SHARE",
        fromStakeholderId: "a",
        toStakeholderId: "b",
        shareClassId: "common",
        shareId: "cs1",
        quantity: 400n,
        effectiveDate: date("2025-06-01"),
      }),
    ];
    const before = positionsAsOf(ledger, date("2025-05-31"));
    expect(qty(before, "a")).toBe(1_000n);
    expect(qty(before, "b")).toBe(0n);
    const after = positionsAsOf(ledger, date("2025-06-01"));
    expect(qty(after, "a")).toBe(600n);
    expect(qty(after, "b")).toBe(400n);
    expect(
      after.positions.find((p) => p.stakeholderId === "b")?.shareClassId,
    ).toBe("common");
  });

  test("transfer without class/plan inherits them from the source lots (never a null-class lot)", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "common",
        shareId: "cs1",
        quantity: 100n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "pref",
        shareId: "ps1",
        quantity: 100n,
      }),
      // no shareClassId / shareId: FIFO across both lots
      entry({
        type: "TRANSFER",
        kind: "SHARE",
        fromStakeholderId: "a",
        toStakeholderId: "b",
        quantity: 150n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "OPTION",
        toStakeholderId: "e",
        equityPlanId: "plan",
        optionId: "o1",
        quantity: 40n,
      }),
      // option transfer without equityPlanId / optionId
      entry({
        type: "TRANSFER",
        kind: "OPTION",
        fromStakeholderId: "e",
        toStakeholderId: "f",
        quantity: 10n,
      }),
    ];
    const snap = positionsAsOf(ledger, date("2025-12-31"), {
      equityPlans: [plan],
    });
    const b = snap.positions.filter((p) => p.stakeholderId === "b");
    expect(b.map((p) => [p.shareClassId, p.quantity])).toEqual([
      ["common", 100n],
      ["pref", 50n],
    ]);
    expect(
      snap.positions.some((p) => p.kind === "SHARE" && p.shareClassId === null),
    ).toBe(false);
    const f = snap.positions.find((p) => p.stakeholderId === "f");
    expect(f).toMatchObject({
      kind: "OPTION",
      equityPlanId: "plan",
      shareClassId: "common",
      quantity: 10n,
    });
    // pool unchanged by a transfer between holders
    expect(snap.pools[0]).toMatchObject({ granted: 40n, available: 960n });
  });

  test("FIFO debit across lots when no security id is given", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "common",
        shareId: "cs1",
        quantity: 100n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "common",
        shareId: "cs2",
        quantity: 100n,
      }),
      entry({
        type: "REPURCHASE",
        kind: "SHARE",
        fromStakeholderId: "a",
        shareClassId: "common",
        quantity: 150n,
      }),
    ];
    const snap = positionsAsOf(ledger, date("2025-12-31"));
    expect(snap.positions.map((p) => [p.securityId, p.quantity])).toEqual([
      ["cs2", 50n],
    ]);
  });

  test("overdraft throws LedgerIntegrityError", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "common",
        quantity: 10n,
      }),
      entry({
        type: "CANCELLATION",
        kind: "SHARE",
        fromStakeholderId: "a",
        shareClassId: "common",
        quantity: 11n,
      }),
    ];
    expect(() => positionsAsOf(ledger, date("2025-12-31"))).toThrow(
      LedgerIntegrityError,
    );
  });

  test("missing stakeholder / counterparty / unknown plan throw", () => {
    expect(() =>
      positionsAsOf(
        [entry({ type: "ISSUANCE", kind: "SHARE", quantity: 1n })],
        date("2025-12-31"),
      ),
    ).toThrow(/requires toStakeholderId/);
    expect(() =>
      positionsAsOf(
        [
          entry({
            type: "ISSUANCE",
            kind: "SHARE",
            toStakeholderId: "a",
            quantity: 1n,
          }),
          entry({
            type: "TRANSFER",
            kind: "SHARE",
            fromStakeholderId: "a",
            quantity: 1n,
          }),
        ],
        date("2025-12-31"),
      ),
    ).toThrow(/requires toStakeholderId/);
    expect(() =>
      positionsAsOf(
        [
          entry({
            type: "RETURN_TO_POOL",
            kind: "SHARE",
            equityPlanId: "nope",
            quantity: 1n,
          }),
        ],
        date("2025-12-31"),
      ),
    ).toThrow(/unknown equity plan/);
  });

  test("option lifecycle updates the pool", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "OPTION",
        toStakeholderId: "e1",
        equityPlanId: "plan",
        optionId: "o1",
        quantity: 300n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "OPTION",
        toStakeholderId: "e2",
        equityPlanId: "plan",
        optionId: "o2",
        quantity: 200n,
      }),
      entry({
        type: "EXERCISE",
        kind: "OPTION",
        fromStakeholderId: "e1",
        equityPlanId: "plan",
        optionId: "o1",
        quantity: 100n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "e1",
        shareClassId: "common",
        quantity: 100n,
      }),
      entry({
        type: "CANCELLATION",
        kind: "OPTION",
        fromStakeholderId: "e2",
        equityPlanId: "plan",
        optionId: "o2",
        quantity: 200n,
      }),
    ];
    const snap = positionsAsOf(ledger, date("2025-12-31"), {
      equityPlans: [plan],
    });
    expect(qty(snap, "e1", "OPTION")).toBe(200n);
    expect(qty(snap, "e1", "SHARE")).toBe(100n);
    expect(qty(snap, "e2", "OPTION")).toBe(0n);
    expect(snap.positions.find((p) => p.kind === "OPTION")?.shareClassId).toBe(
      "common",
    );
    expect(snap.pools).toEqual([
      {
        equityPlanId: "plan",
        shareClassId: "common",
        reserved: 1_000n,
        granted: 200n,
        exercised: 100n,
        retired: 0n,
        returned: 0n,
        available: 700n,
      },
    ]);
  });

  test("RETIRE plans do not recycle cancelled options; RETURN_TO_POOL adds back", () => {
    const retirePlan: EquityPlanInput = {
      ...plan,
      cancellationBehavior: "RETIRE",
    };
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "OPTION",
        toStakeholderId: "e1",
        equityPlanId: "plan",
        optionId: "o1",
        quantity: 300n,
      }),
      entry({
        type: "CANCELLATION",
        kind: "OPTION",
        fromStakeholderId: "e1",
        equityPlanId: "plan",
        optionId: "o1",
        quantity: 300n,
      }),
      entry({
        type: "RETURN_TO_POOL",
        kind: "SHARE",
        equityPlanId: "plan",
        quantity: 50n,
      }),
    ];
    const [pool] = positionsAsOf(ledger, date("2025-12-31"), {
      equityPlans: [retirePlan],
    }).pools;
    expect(pool?.retired).toBe(300n);
    expect(pool?.available).toBe(1_000n - 300n + 50n);
  });

  test("convertibles carry principal, close on conversion/cancellation, and transfer whole", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SAFE",
        toStakeholderId: "inv",
        safeId: "s1",
        amount: d("100000"),
      }),
      entry({
        type: "ISSUANCE",
        kind: "CONVERTIBLE_NOTE",
        toStakeholderId: "inv",
        convertibleNoteId: "n1",
        amount: d("50000"),
        effectiveDate: date("2025-02-01"),
      }),
      entry({
        type: "TRANSFER",
        kind: "SAFE",
        fromStakeholderId: "inv",
        toStakeholderId: "inv2",
        safeId: "s1",
        effectiveDate: date("2025-03-01"),
      }),
      entry({
        type: "CONVERSION",
        kind: "CONVERTIBLE_NOTE",
        fromStakeholderId: "inv",
        convertibleNoteId: "n1",
        effectiveDate: date("2025-04-01"),
      }),
    ];
    const mid = positionsAsOf(ledger, date("2025-02-15"));
    expect(outstandingPrincipal(mid).get("USD")?.toString()).toBe("150000");
    const end = positionsAsOf(ledger, date("2025-12-31"));
    expect(end.positions).toHaveLength(1);
    expect(end.positions[0]).toMatchObject({
      stakeholderId: "inv2",
      kind: "SAFE",
      quantity: 0n,
    });
    expect(end.positions[0]?.principal?.toString()).toBe("100000");
  });

  test("closing or transferring an unknown convertible throws", () => {
    expect(() =>
      positionsAsOf(
        [
          entry({
            type: "CANCELLATION",
            kind: "SAFE",
            fromStakeholderId: "a",
            safeId: "x",
          }),
        ],
        date("2025-12-31"),
      ),
    ).toThrow(LedgerIntegrityError);
    expect(() =>
      positionsAsOf(
        [
          entry({
            type: "TRANSFER",
            kind: "SAFE",
            fromStakeholderId: "a",
            toStakeholderId: "b",
            safeId: "x",
          }),
        ],
        date("2025-12-31"),
      ),
    ).toThrow(LedgerIntegrityError);
  });

  test("split scales shares, options and pool of the class, rounding down per lot", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "common",
        quantity: 1_001n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "b",
        shareClassId: "preferred",
        quantity: 500n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "OPTION",
        toStakeholderId: "e",
        equityPlanId: "plan",
        optionId: "o1",
        quantity: 100n,
      }),
      entry({
        type: "SPLIT",
        kind: "SHARE",
        shareClassId: "common",
        splitNumerator: 3n,
        splitDenominator: 2n,
        effectiveDate: date("2025-06-01"),
      }),
    ];
    const snap = positionsAsOf(ledger, date("2025-12-31"), {
      equityPlans: [plan],
    });
    expect(qty(snap, "a")).toBe(1_501n);
    expect(qty(snap, "b")).toBe(500n);
    expect(qty(snap, "e", "OPTION")).toBe(150n);
    expect(snap.pools[0]).toMatchObject({
      reserved: 1_500n,
      granted: 150n,
      available: 1_350n,
    });
  });

  test("invalid split throws", () => {
    expect(() =>
      positionsAsOf(
        [
          entry({
            type: "SPLIT",
            kind: "SHARE",
            shareClassId: "common",
            splitNumerator: 0n,
            splitDenominator: 1n,
          }),
        ],
        date("2025-12-31"),
      ),
    ).toThrow(/positive ratio/);
  });

  test("investment-backed issuance gets a stable security id; warrants debit by class", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "pref",
        investmentId: "inv1",
        quantity: 10n,
      }),
      entry({
        type: "ISSUANCE",
        kind: "WARRANT",
        toStakeholderId: "a",
        shareClassId: "pref",
        quantity: 5n,
      }),
      entry({
        type: "CANCELLATION",
        kind: "WARRANT",
        fromStakeholderId: "a",
        shareClassId: "pref",
        quantity: 2n,
      }),
    ];
    const snap = positionsAsOf(ledger, date("2025-12-31"));
    expect(snap.positions.find((p) => p.kind === "SHARE")?.securityId).toBe(
      "investment:inv1",
    );
    expect(qty(snap, "a", "WARRANT")).toBe(3n);
  });

  test("pure: does not mutate input and is repeatable", () => {
    const ledger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "a",
        shareClassId: "common",
        quantity: 10n,
      }),
    ];
    const copy = structuredClone(ledger);
    const a = positionsAsOf(ledger, date("2025-12-31"));
    const b = positionsAsOf(ledger, date("2025-12-31"));
    expect(a).toEqual(b);
    expect(ledger).toEqual(copy);
    expect(a.positions[0]?.principal).toBeNull();
  });
});
