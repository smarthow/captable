import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  LedgerWriteError,
  ledgerStatusFor,
  materialChanges,
  removeSecurityIssuance,
  syncSecurityIssuance,
} from "./ledger-writer";

const { appendLedgerEntries } = vi.hoisted(() => ({
  appendLedgerEntries: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("./service", () => ({ appendLedgerEntries }));

const D = (v: string) => new Prisma.Decimal(v);
const actor = { companyId: "co_1", actorUserId: "u_1" };

const shareInput = (over: Record<string, unknown> = {}) => ({
  ...actor,
  kind: "SHARE" as const,
  sourceId: "share_1",
  status: "DRAFT" as const,
  stakeholderId: "sh_1",
  shareClassId: "class_1",
  quantity: 1_000n,
  pricePerShare: D("0.5"),
  amount: D("500"),
  currency: "USD",
  effectiveDate: new Date("2025-01-01T00:00:00Z"),
  boardApprovalDate: new Date("2024-12-20T00:00:00Z"),
  ...over,
});

/** The posted row the writer would have stored for `shareInput()`. */
const postedRow = (over: Record<string, unknown> = {}) => ({
  id: "tx_1",
  status: "POSTED",
  kind: "SHARE",
  toStakeholderId: "sh_1",
  shareClassId: "class_1",
  equityPlanId: null,
  quantity: 1_000n,
  pricePerShare: D("0.5"),
  amount: D("500"),
  currency: "USD",
  effectiveDate: new Date("2025-01-01T00:00:00Z"),
  ...over,
});

function fakeTx(existing: Record<string, unknown> | null, postedCount = 0) {
  const st = {
    findFirst: vi.fn().mockResolvedValue(existing),
    create: vi.fn().mockResolvedValue({ id: "tx_new" }),
    update: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
    count: vi.fn().mockResolvedValue(postedCount),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const member = {
    findFirst: vi.fn().mockResolvedValue({ id: "m_1", user: { name: "Ann" } }),
  };
  return {
    tx: { securityTransaction: st, member } as never,
    st,
    member,
  };
}

beforeEach(() => {
  appendLedgerEntries.mockReset();
  appendLedgerEntries.mockResolvedValue({
    success: true,
    transactionIds: ["tx_posted"],
  });
});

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

describe("materialChanges", () => {
  const posted = postedRow();

  test("numerically equal decimals and identical dates are not changes", () => {
    expect(
      materialChanges(posted, {
        ...posted,
        pricePerShare: D("0.500"),
        amount: D("500.00"),
      }),
    ).toEqual([]);
  });

  test("integers keep their trailing zeros", () => {
    expect(materialChanges(posted, { ...posted, amount: D("50") })).toEqual([
      "amount",
    ]);
  });

  test("detects holder, quantity and price changes", () => {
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

describe("syncSecurityIssuance", () => {
  test("draft with no issuance yet: stores a non-posted row, no pipeline", async () => {
    const { tx, st } = fakeTx(null);
    const r = await syncSecurityIssuance(tx, shareInput());
    expect(r.transactionId).toBe("tx_new");
    expect(st.findFirst).toHaveBeenCalledWith({
      where: {
        companyId: "co_1",
        type: "ISSUANCE",
        parentTransactionId: null,
        reversalOfId: null,
        shareId: "share_1",
      },
    });
    expect(st.create.mock.calls[0]?.[0].data).toMatchObject({
      status: "DRAFT",
      type: "ISSUANCE",
      kind: "SHARE",
      shareId: "share_1",
      companyId: "co_1",
      createdById: "m_1",
      quantity: 1_000n,
    });
    expect(appendLedgerEntries).not.toHaveBeenCalled();
  });

  test("posted with no issuance yet: goes through appendLedgerEntries", async () => {
    const { tx, st } = fakeTx(null);
    const r = await syncSecurityIssuance(tx, shareInput({ status: "POSTED" }));
    expect(r.transactionId).toBe("tx_posted");
    expect(st.create).not.toHaveBeenCalled();
    const [, actorCtx, drafts] = appendLedgerEntries.mock.calls[0] ?? [];
    expect(actorCtx).toMatchObject({ companyId: "co_1", memberId: "m_1" });
    expect(drafts[0]).toMatchObject({
      type: "ISSUANCE",
      kind: "SHARE",
      shareId: "share_1",
      needsCertificate: false,
      toStakeholderId: "sh_1",
    });
  });

  test("SAFE: quantity forced to 0, links safeId", async () => {
    const { tx } = fakeTx(null);
    await syncSecurityIssuance(
      tx,
      shareInput({
        kind: "SAFE",
        sourceId: "safe_1",
        status: "POSTED",
        quantity: 5n,
        shareClassId: null,
      }),
    );
    const drafts = appendLedgerEntries.mock.calls[0]?.[2];
    expect(drafts[0]).toMatchObject({
      kind: "SAFE",
      safeId: "safe_1",
      shareId: null,
      quantity: 0n,
    });
  });

  test("pipeline rejection surfaces as LedgerWriteError", async () => {
    appendLedgerEntries.mockResolvedValue({
      success: false,
      issues: [
        {
          code: "core.authorized_exceeded",
          severity: "error",
          message: "too many",
        },
      ],
    });
    const { tx } = fakeTx(null);
    await expect(
      syncSecurityIssuance(tx, shareInput({ status: "POSTED" })),
    ).rejects.toThrow(LedgerWriteError);
  });

  test("existing draft is mirrored", async () => {
    const { tx, st } = fakeTx({ id: "tx_1", status: "DRAFT" });
    await syncSecurityIssuance(tx, shareInput({ quantity: 2_000n }));
    const call = st.update.mock.calls[0]?.[0];
    expect(call.where).toEqual({ id: "tx_1" });
    expect(call.data).toMatchObject({ quantity: 2_000n, status: "DRAFT" });
    expect(call.data).not.toHaveProperty("companyId");
  });

  test("existing draft becoming effective is re-posted through the pipeline", async () => {
    const { tx, st } = fakeTx({ id: "tx_1", status: "DRAFT" });
    await syncSecurityIssuance(tx, shareInput({ status: "POSTED" }));
    expect(st.delete).toHaveBeenCalledWith({ where: { id: "tx_1" } });
    expect(appendLedgerEntries).toHaveBeenCalledTimes(1);
  });

  test("posted issuance: no-op when nothing material changed", async () => {
    const { tx, st } = fakeTx(postedRow());
    const r = await syncSecurityIssuance(
      tx,
      shareInput({ status: "POSTED", pricePerShare: D("0.50") }),
    );
    expect(r.transactionId).toBe("tx_1");
    expect(st.update).not.toHaveBeenCalled();
    expect(appendLedgerEntries).not.toHaveBeenCalled();
  });

  test("posted issuance: material edits and un-posting are rejected", async () => {
    const { tx } = fakeTx(postedRow());
    const edit = syncSecurityIssuance(
      tx,
      shareInput({ status: "POSTED", quantity: 1n }),
    );
    await expect(edit).rejects.toThrow(LedgerWriteError);
    await expect(edit).rejects.toMatchObject({
      issues: [
        {
          code: "transactions.posted_immutable",
          params: { fields: "quantity" },
        },
      ],
    });
    await expect(
      syncSecurityIssuance(tx, shareInput({ status: "DRAFT" })),
    ).rejects.toThrow(/status can't be edited/);
  });

  test("actor must be an active member", async () => {
    const { tx, member } = fakeTx(null);
    member.findFirst.mockResolvedValue(null);
    await expect(syncSecurityIssuance(tx, shareInput())).rejects.toThrow(
      LedgerWriteError,
    );
  });
});

describe("removeSecurityIssuance", () => {
  test("deletes non-posted rows", async () => {
    const { tx, st } = fakeTx(null, 0);
    await removeSecurityIssuance(tx, {
      ...actor,
      kind: "OPTION",
      sourceId: "o_1",
    });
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
      removeSecurityIssuance(tx, { ...actor, kind: "SAFE", sourceId: "s_1" }),
    ).rejects.toThrow(/can't be deleted/);
    expect(st.deleteMany).not.toHaveBeenCalled();
  });
});
