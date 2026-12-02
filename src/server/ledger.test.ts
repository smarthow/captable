import { Prisma, type Share } from "@prisma/client";
import { describe, expect, test, vi } from "vitest";
import type { TPrismaOrTransaction } from "./db";
import {
  LedgerImmutableError,
  convertibleNoteIssuance,
  ledgerStatusFor,
  materialChanges,
  optionIssuance,
  removeSecurityLedger,
  safeIssuance,
  shareIssuance,
  syncIssuance,
} from "./ledger";

const D = (v: string) => new Prisma.Decimal(v);

const share = (over: Partial<Share> = {}): Share =>
  ({
    id: "share_1",
    companyId: "co_1",
    stakeholderId: "sh_1",
    shareClassId: "class_1",
    status: "DRAFT",
    certificateId: "CS-1",
    quantity: 1_000n,
    pricePerShare: D("0.5"),
    capitalContribution: D("500"),
    ipContribution: null,
    debtCancelled: null,
    otherContributions: null,
    currency: "USD",
    issueDate: new Date("2025-01-01T00:00:00Z"),
    boardApprovalDate: new Date("2024-12-20T00:00:00Z"),
    ...over,
  }) as Share;

function fakeTx(existing: Record<string, unknown> | null, postedCount = 0) {
  const st = {
    findFirst: vi.fn().mockResolvedValue(existing),
    create: vi.fn().mockResolvedValue({}),
    update: vi.fn().mockResolvedValue({}),
    count: vi.fn().mockResolvedValue(postedCount),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  return {
    tx: { securityTransaction: st } as unknown as TPrismaOrTransaction,
    st,
  };
}

describe("ledgerStatusFor", () => {
  test("maps record statuses", () => {
    expect(ledgerStatusFor("DRAFT")).toBe("DRAFT");
    expect(ledgerStatusFor("PENDING")).toBe("PENDING_APPROVAL");
    for (const s of [
      "ACTIVE",
      "SIGNED",
      "EXERCISED",
      "CANCELLED",
      "EXPIRED",
      "CONVERTED",
      "REPAID",
    ]) {
      expect(ledgerStatusFor(s)).toBe("POSTED");
    }
  });
});

describe("issuance builders", () => {
  test("share", () => {
    expect(
      shareIssuance(share({ status: "ACTIVE" }), { createdById: "m_1" }),
    ).toMatchObject({
      companyId: "co_1",
      type: "ISSUANCE",
      kind: "SHARE",
      status: "POSTED",
      quantity: 1_000n,
      toStakeholderId: "sh_1",
      shareClassId: "class_1",
      shareId: "share_1",
      createdById: "m_1",
    });
  });

  test("option, safe and note", () => {
    const base = {
      id: "x",
      companyId: "co_1",
      stakeholderId: "sh_1",
      status: "ACTIVE",
      currency: "USD",
      issueDate: new Date(0),
      boardApprovalDate: new Date(0),
    };
    expect(
      optionIssuance({
        ...base,
        equityPlanId: "plan",
        quantity: 5n,
        exercisePrice: D("1"),
      } as never),
    ).toMatchObject({
      kind: "OPTION",
      equityPlanId: "plan",
      optionId: "x",
      quantity: 5n,
    });
    expect(safeIssuance({ ...base, capital: D("100") } as never)).toMatchObject(
      { kind: "SAFE", safeId: "x", quantity: 0n },
    );
    expect(
      convertibleNoteIssuance({ ...base, capital: D("100") } as never),
    ).toMatchObject({
      kind: "CONVERTIBLE_NOTE",
      convertibleNoteId: "x",
      createdById: null,
    });
  });
});

describe("materialChanges", () => {
  const posted = shareIssuance(
    share({ status: "ACTIVE" }),
  ) as unknown as Record<string, unknown>;

  test("numerically equal decimals and identical dates are not changes", () => {
    const same = {
      ...posted,
      pricePerShare: D("0.500"),
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
    };
    expect(materialChanges(posted, same)).toEqual([]);
  });

  test("integers keep their trailing zeros", () => {
    expect(materialChanges(posted, { ...posted, amount: D("50") })).toEqual([
      "amount",
    ]);
    expect(materialChanges(posted, { ...posted, amount: D("500.00") })).toEqual(
      [],
    );
  });

  test("detects quantity, holder and price changes", () => {
    expect(
      materialChanges(posted, {
        ...posted,
        quantity: 999n,
        toStakeholderId: "sh_2",
        pricePerShare: D("0.6"),
      }),
    ).toEqual(["toStakeholderId", "quantity", "pricePerShare"]);
  });
});

describe("syncIssuance", () => {
  test("creates the issuance when none exists", async () => {
    const { tx, st } = fakeTx(null);
    const desired = shareIssuance(share());
    await syncIssuance(tx, { shareId: "share_1" }, desired);
    expect(st.findFirst).toHaveBeenCalledWith({
      where: {
        shareId: "share_1",
        companyId: "co_1",
        type: "ISSUANCE",
        parentTransactionId: null,
        reversalOfId: null,
      },
    });
    expect(st.create).toHaveBeenCalledWith({ data: desired });
  });

  test("mirrors a non-posted issuance (keeps creator and company)", async () => {
    const { tx, st } = fakeTx({ id: "tx_1", status: "DRAFT" });
    await syncIssuance(
      tx,
      { shareId: "share_1" },
      shareIssuance(share({ quantity: 2_000n }), { createdById: "m_2" }),
    );
    const call = st.update.mock.calls[0]?.[0];
    expect(call.where).toEqual({ id: "tx_1" });
    expect(call.data).toMatchObject({ quantity: 2_000n, status: "DRAFT" });
    expect(call.data).not.toHaveProperty("companyId");
    expect(call.data).not.toHaveProperty("createdById");
  });

  test("posting a draft is an update", async () => {
    const { tx, st } = fakeTx({ id: "tx_1", status: "DRAFT" });
    await syncIssuance(
      tx,
      { shareId: "share_1" },
      shareIssuance(share({ status: "ACTIVE" })),
    );
    expect(st.update.mock.calls[0]?.[0].data.status).toBe("POSTED");
  });

  test("posted issuance: no-op when nothing material changed", async () => {
    const posted = {
      id: "tx_1",
      ...shareIssuance(share({ status: "ACTIVE" })),
    };
    const { tx, st } = fakeTx(posted);
    await syncIssuance(
      tx,
      { shareId: "share_1" },
      shareIssuance(share({ status: "SIGNED" })),
    );
    expect(st.update).not.toHaveBeenCalled();
    expect(st.create).not.toHaveBeenCalled();
  });

  test("posted issuance: material edits and un-posting are rejected", async () => {
    const posted = {
      id: "tx_1",
      ...shareIssuance(share({ status: "ACTIVE" })),
    };
    const { tx } = fakeTx(posted);
    await expect(
      syncIssuance(
        tx,
        { shareId: "share_1" },
        shareIssuance(share({ status: "ACTIVE", quantity: 1n })),
      ),
    ).rejects.toThrow(LedgerImmutableError);
    await expect(
      syncIssuance(
        tx,
        { shareId: "share_1" },
        shareIssuance(share({ status: "DRAFT" })),
      ),
    ).rejects.toThrow(/status can't be edited/);
  });
});

describe("removeSecurityLedger", () => {
  test("deletes non-posted rows", async () => {
    const { tx, st } = fakeTx(null, 0);
    await removeSecurityLedger(tx, "co_1", { optionId: "o_1" });
    expect(st.count).toHaveBeenCalledWith({
      where: { optionId: "o_1", companyId: "co_1", status: "POSTED" },
    });
    expect(st.deleteMany).toHaveBeenCalledWith({
      where: { optionId: "o_1", companyId: "co_1" },
    });
  });

  test("refuses when anything is posted", async () => {
    const { tx, st } = fakeTx(null, 1);
    await expect(
      removeSecurityLedger(tx, "co_1", { safeId: "s_1" }),
    ).rejects.toThrow(LedgerImmutableError);
    expect(st.deleteMany).not.toHaveBeenCalled();
  });
});
