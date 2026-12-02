import type { TPrismaOrTransaction } from "@/server/db";
import { describe, expect, it, vi } from "vitest";
import { loadGroupStructure } from "./load-overview";

const MEMBER_FILTER = {
  userId: "user_1",
  status: "ACTIVE",
  isOnboarded: true,
};

const related = (id: string, name: string) => ({
  id,
  name,
  publicId: `pub-${id}`,
  ownershipPct: { toString: () => "1" },
  settings: { jurisdictionCode: "BR", functionalCurrency: "BRL" },
  users: [{ id: `member-${id}` }],
});

const mockDb = ({
  company,
  parent = null,
  subsidiaries = [],
}: {
  company: { parentCompanyId: string | null; ownershipPct: unknown } | null;
  parent?: ReturnType<typeof related> | null;
  subsidiaries?: ReturnType<typeof related>[];
}) => {
  const db = {
    company: {
      findUnique: vi.fn().mockResolvedValue(company),
      findFirst: vi.fn().mockResolvedValue(parent),
      findMany: vi.fn().mockResolvedValue(subsidiaries),
    },
  };
  return { db, client: db as unknown as TPrismaOrTransaction };
};

describe("loadGroupStructure", () => {
  it("only queries related companies where the viewer is an active, onboarded member", async () => {
    const { db, client } = mockDb({
      company: { parentCompanyId: "parent_1", ownershipPct: null },
      subsidiaries: [related("sub_1", "Sub Ltda.")],
    });

    await loadGroupStructure({ db: client, companyId: "c1", userId: "user_1" });

    const parentQuery = db.company.findFirst.mock.calls[0]?.[0];
    expect(parentQuery.where).toEqual({
      id: "parent_1",
      users: { some: MEMBER_FILTER },
    });
    expect(parentQuery.select.users.where).toEqual(MEMBER_FILTER);

    const subsidiariesQuery = db.company.findMany.mock.calls[0]?.[0];
    expect(subsidiariesQuery.where).toEqual({
      parentCompanyId: "c1",
      users: { some: MEMBER_FILTER },
    });
    expect(subsidiariesQuery.select.users.where).toEqual(MEMBER_FILTER);
  });

  it("represents an inaccessible parent only by this company's own row", async () => {
    const { client } = mockDb({
      company: {
        parentCompanyId: "parent_1",
        ownershipPct: { toString: () => "1" },
      },
      parent: null,
    });

    const group = await loadGroupStructure({
      db: client,
      companyId: "c1",
      userId: "user_1",
    });

    expect(group).toEqual({
      parent: { access: "restricted", ownershipPct: "1" },
      subsidiaries: [],
    });
  });

  it("returns visible subsidiaries with the viewer's member id", async () => {
    const { client } = mockDb({
      company: { parentCompanyId: null, ownershipPct: null },
      subsidiaries: [related("sub_1", "Sub Ltda.")],
    });

    const group = await loadGroupStructure({
      db: client,
      companyId: "c1",
      userId: "user_1",
    });

    expect(group?.subsidiaries).toEqual([
      {
        id: "sub_1",
        name: "Sub Ltda.",
        publicId: "pub-sub_1",
        memberId: "member-sub_1",
        jurisdictionCode: "BR",
        functionalCurrency: "BRL",
        ownershipPct: "1",
      },
    ]);
  });

  it("does not query a parent when the company has none", async () => {
    const { db, client } = mockDb({
      company: { parentCompanyId: null, ownershipPct: null },
    });

    expect(
      await loadGroupStructure({ db: client, companyId: "c1", userId: "u" }),
    ).toBeNull();
    expect(db.company.findFirst).not.toHaveBeenCalled();
  });
});
