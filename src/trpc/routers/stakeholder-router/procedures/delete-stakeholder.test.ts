import { beforeEach, describe, expect, test, vi } from "vitest";

const auditCreate = vi.fn();

vi.mock("@/server/audit", () => ({
  Audit: { create: (...args: unknown[]) => auditCreate(...args) },
}));

// The tRPC builder pulls in env/auth/db at import time; the handler is tested
// directly, so a chainable stub is enough.
vi.mock("@/trpc/api/trpc", () => {
  const builder = {
    meta: () => builder,
    input: () => builder,
    mutation: () => builder,
  };
  return { withAccessControl: builder };
});

const { deleteStakeholderHandler, describeHoldings } = await import(
  "./delete-stakeholder"
);

const COMPANY_ID = "company-a";

type Counts = {
  shares?: number;
  options?: number;
  safes?: number;
  convertibleNotes?: number;
  investments?: number;
};

const makeDb = ({
  stakeholder = { id: "sh-1", name: "Jane Doe" } as {
    id: string;
    name: string;
  } | null,
  counts = {} as Counts,
} = {}) => {
  const count = (n = 0) => vi.fn().mockResolvedValue(n);
  const tx = {
    stakeholder: {
      findFirst: vi.fn().mockResolvedValue(stakeholder),
      delete: vi.fn().mockResolvedValue(stakeholder),
    },
    share: { count: count(counts.shares) },
    option: { count: count(counts.options) },
    safe: { count: count(counts.safes) },
    convertibleNote: { count: count(counts.convertibleNotes) },
    investment: { count: count(counts.investments) },
    dataRoomRecipient: { deleteMany: vi.fn() },
    updateRecipient: { deleteMany: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(
      async (fn: (t: typeof tx) => Promise<unknown>, _opts?: unknown) =>
        fn(tx),
    ),
  };
  return { db, tx };
};

const run = (db: ReturnType<typeof makeDb>["db"], id = "sh-1") =>
  deleteStakeholderHandler({
    input: { id },
    ctx: {
      // biome-ignore lint/suspicious/noExplicitAny: minimal test double
      db: db as any,
      // biome-ignore lint/suspicious/noExplicitAny: minimal test double
      session: { user: { id: "user-1", name: "Admin" } } as any,
      // biome-ignore lint/suspicious/noExplicitAny: minimal test double
      membership: { companyId: COMPANY_ID } as any,
      requestIp: "127.0.0.1",
      userAgent: "vitest",
    },
  });

describe("describeHoldings", () => {
  test("returns empty string when nothing is held", () => {
    expect(
      describeHoldings({
        shares: 0,
        options: 0,
        safes: 0,
        convertibleNotes: 0,
        investments: 0,
      }),
    ).toBe("");
  });

  test("pluralises and joins holdings", () => {
    expect(
      describeHoldings({
        shares: 2,
        options: 1,
        safes: 0,
        convertibleNotes: 3,
        investments: 0,
      }),
    ).toBe("2 share certificates, 1 option grant and 3 convertible notes");
  });
});

describe("deleteStakeholderHandler", () => {
  beforeEach(() => {
    auditCreate.mockReset();
  });

  test("deletes a stakeholder with no securities and writes an audit entry", async () => {
    const { db, tx } = makeDb();

    const result = await run(db);

    expect(result).toEqual({
      success: true,
      message: "Successfully removed the stakeholder",
    });
    expect(tx.stakeholder.findFirst).toHaveBeenCalledWith({
      where: { id: "sh-1", companyId: COMPANY_ID },
      select: { id: true, name: true },
    });
    expect(tx.dataRoomRecipient.deleteMany).toHaveBeenCalledWith({
      where: { stakeholderId: "sh-1" },
    });
    expect(tx.updateRecipient.deleteMany).toHaveBeenCalledWith({
      where: { stakeholderId: "sh-1" },
    });
    expect(tx.stakeholder.delete).toHaveBeenCalledWith({
      where: { id: "sh-1", companyId: COMPANY_ID },
    });
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "stakeholder.deleted",
        companyId: COMPANY_ID,
        target: [{ type: "stakeholder", id: "sh-1" }],
      }),
      tx,
    );
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable",
    });
  });

  test.each<[keyof Counts, string]>([
    ["shares", "1 share certificate"],
    ["options", "1 option grant"],
    ["safes", "1 SAFE"],
    ["convertibleNotes", "1 convertible note"],
    ["investments", "1 investment"],
  ])(
    "blocks deletion when the stakeholder holds %s",
    async (kind, description) => {
      const { db, tx } = makeDb({ counts: { [kind]: 1 } });

      const result = await run(db);

      expect(result.success).toBe(false);
      expect(result).toMatchObject({
        code: "HAS_SECURITIES",
        holdings: expect.objectContaining({ [kind]: 1 }),
      });
      expect(result.message).toContain(`Cannot delete Jane Doe`);
      expect(result.message).toContain(description);
      expect(tx.stakeholder.delete).not.toHaveBeenCalled();
      expect(tx.dataRoomRecipient.deleteMany).not.toHaveBeenCalled();
      expect(tx.updateRecipient.deleteMany).not.toHaveBeenCalled();
      expect(auditCreate).not.toHaveBeenCalled();
    },
  );

  test("does not touch any rows for a stakeholder of another company", async () => {
    const { db, tx } = makeDb({ stakeholder: null });

    const result = await run(db, "other-company-stakeholder");

    expect(result).toMatchObject({ success: false, code: "NOT_FOUND" });
    expect(tx.share.count).not.toHaveBeenCalled();
    expect(tx.dataRoomRecipient.deleteMany).not.toHaveBeenCalled();
    expect(tx.updateRecipient.deleteMany).not.toHaveBeenCalled();
    expect(tx.stakeholder.delete).not.toHaveBeenCalled();
  });

  test("returns a generic error when the transaction fails", async () => {
    const { db } = makeDb();
    db.$transaction.mockRejectedValueOnce(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await run(db);

    expect(result).toMatchObject({ success: false, code: "UNKNOWN" });
    spy.mockRestore();
  });
});
