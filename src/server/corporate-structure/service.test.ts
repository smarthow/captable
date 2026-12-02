import { CorporateStructureError } from "@/lib/corporate-structure";
import { buildCompanyPresetFor } from "@/lib/jurisdictions";
import type { TPrismaOrTransaction } from "@/server/db";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  getCorporateStructure,
  hasSecuritiesOrLedger,
  updateCorporateStructure,
} from "./service";

vi.mock("server-only", () => ({}));

const authorize = vi.fn();
vi.mock("@/lib/rbac/authorize", () => ({
  authorize: (...a: unknown[]) => authorize(...a),
}));

const auditCreate = vi.fn();
vi.mock("@/server/audit", () => ({
  Audit: { create: (...a: unknown[]) => auditCreate(...a) },
}));

const COMPANY = "co_sub";
const USER = "user_1";
const actor = {
  userId: USER,
  userName: "Ana",
  requestIp: "127.0.0.1",
  userAgent: "test",
};

interface Fake {
  parentCompanyId?: string | null;
  securities?: number;
  memberOf?: string[];
  /** Subsidiaries: id → whether the viewer is a member. */
  subsidiaries?: Record<string, boolean>;
  /** company id → its parent, for the cycle check. */
  parents?: Record<string, string | null>;
}

function fakeDb(f: Fake = {}) {
  const memberOf = new Set(f.memberOf ?? []);
  const subs = Object.entries(f.subsidiaries ?? {});
  const count = vi.fn(async () => f.securities ?? 0);
  const db = {
    companySettings: {
      findUnique: vi.fn(async () => ({
        jurisdictionCode: "BR",
        entityType: "LTDA",
        functionalCurrency: "BRL",
        locale: "pt-BR",
        enabledModules: ["captable"],
        vestingTemplates: [],
        instrumentTemplates: [],
      })),
      upsert: vi.fn(async () => ({})),
    },
    company: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: COMPANY,
        name: "Sub Ltda",
        parentCompanyId: f.parentCompanyId ?? null,
        ownershipPct: null,
      })),
      findMany: vi.fn(async (args: { where: { users?: unknown } }) =>
        subs
          .filter(([, member]) => !args.where.users || member)
          .map(([id]) => ({ id, name: `Company ${id}` })),
      ),
      count: vi.fn(async () => subs.length),
      findFirst: vi.fn(async (args: { where: { id: string } }) =>
        memberOf.has(args.where.id)
          ? { id: args.where.id, name: `Company ${args.where.id}` }
          : null,
      ),
      findUnique: vi.fn(async (args: { where: { id: string } }) => ({
        parentCompanyId: f.parents?.[args.where.id] ?? null,
      })),
      update: vi.fn(async () => ({})),
    },
    $executeRaw: vi.fn(async () => 0),
    shareClass: { updateMany: vi.fn(async () => ({ count: 1 })) },
    member: {
      findMany: vi.fn(async () =>
        [...memberOf].map((id) => ({ company: { id, name: `Company ${id}` } })),
      ),
    },
    share: { count },
    option: { count },
    safe: { count },
    convertibleNote: { count },
    securityTransaction: { count },
  };
  return { db, tx: db as unknown as TPrismaOrTransaction };
}

const input = (overrides: Record<string, unknown> = {}) => ({
  ...buildCompanyPresetFor("BR", "LTDA").settings,
  locale: "pt-BR" as const,
  enabledModules: ["captable" as const],
  parentCompanyId: null,
  parentOwnershipPercent: null,
  ...overrides,
});

const errorCode = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof CorporateStructureError ? e.code : String(e);
  }
};

beforeEach(() => {
  authorize.mockReset();
  authorize.mockResolvedValue({ allowed: true });
  auditCreate.mockReset();
});

describe("getCorporateStructure", () => {
  test("names only subsidiaries the viewer belongs to; counts the rest", async () => {
    const { tx, db } = fakeDb({
      subsidiaries: { a: true, b: false, c: false },
    });
    const r = await getCorporateStructure(tx, COMPANY, USER);
    expect(r.group.subsidiaries.map((s) => s.id)).toEqual(["a"]);
    expect(r.group.hiddenSubsidiaryCount).toBe(2);
    expect(db.company.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { parentCompanyId: COMPANY, users: { some: { userId: USER } } },
    });
  });

  test("current parent's name only when the viewer is a member", async () => {
    const hidden = await getCorporateStructure(
      fakeDb({ parentCompanyId: "p1" }).tx,
      COMPANY,
      USER,
    );
    expect(hidden.group.parent).toEqual({ id: "p1", name: null });
    const shown = await getCorporateStructure(
      fakeDb({ parentCompanyId: "p1", memberOf: ["p1"] }).tx,
      COMPANY,
      USER,
    );
    expect(shown.group.parent).toEqual({ id: "p1", name: "Company p1" });
  });
});

describe("updateCorporateStructure", () => {
  test("a new parent requires company-settings:update there (denial)", async () => {
    const { tx, db } = fakeDb({ memberOf: ["p1"] });
    authorize.mockResolvedValue({ allowed: false });
    expect(
      await errorCode(
        updateCorporateStructure(
          tx,
          COMPANY,
          input({ parentCompanyId: "p1" }),
          actor,
        ),
      ),
    ).toBe("corporateStructure.error.parentForbidden");
    expect(authorize).toHaveBeenCalledWith(
      { type: "user", userId: USER },
      "company-settings",
      "update",
      "p1",
      { tx },
    );
    expect(db.companySettings.upsert).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  test("an unchanged parent is not re-checked (non-member can still save)", async () => {
    const { tx, db } = fakeDb({ parentCompanyId: "p1" });
    await updateCorporateStructure(
      tx,
      COMPANY,
      input({ parentCompanyId: "p1", locale: "en-US" }),
      actor,
    );
    expect(authorize).not.toHaveBeenCalled();
    expect(db.companySettings.upsert).toHaveBeenCalled();
  });

  test("rejects a parent that would create a cycle", async () => {
    const { tx } = fakeDb({
      memberOf: ["grandchild"],
      parents: { grandchild: "child", child: COMPANY },
    });
    expect(
      await errorCode(
        updateCorporateStructure(
          tx,
          COMPANY,
          input({ parentCompanyId: "grandchild" }),
          actor,
        ),
      ),
    ).toBe("corporateStructure.error.groupCycle");
  });

  test("locks jurisdiction/entity/currency once securities exist", async () => {
    const locked = fakeDb({ securities: 3 });
    expect(
      await errorCode(
        updateCorporateStructure(
          locked.tx,
          COMPANY,
          input({ functionalCurrency: "USD" }),
          actor,
        ),
      ),
    ).toBe("corporateStructure.error.lockedFields");
    expect(locked.db.companySettings.upsert).not.toHaveBeenCalled();
    // Other settings stay editable.
    await updateCorporateStructure(
      locked.tx,
      COMPANY,
      input({ locale: "en-US" }),
      actor,
    );
    expect(locked.db.companySettings.upsert).toHaveBeenCalled();
  });

  test("audit summary has old → new values", async () => {
    const { tx } = fakeDb();
    await updateCorporateStructure(
      tx,
      COMPANY,
      input({ functionalCurrency: "USD", locale: "en-US" }),
      actor,
    );
    const [entry] = auditCreate.mock.calls[0] ?? [];
    expect(entry).toMatchObject({
      action: "companySettings.updated",
      companyId: COMPANY,
      actor: { type: "user", id: USER },
    });
    expect(entry.summary).toContain("functionalCurrency: BRL → USD");
    expect(entry.summary).toContain("locale: pt-BR → en-US");
  });
});

describe("updateCorporateStructure — locking and normalization", () => {
  test("takes the ledger's per-company advisory lock before checking", async () => {
    const { tx, db } = fakeDb();
    await updateCorporateStructure(tx, COMPANY, input(), actor);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, key] = db.$executeRaw.mock.calls[0] as unknown as [
      TemplateStringsArray,
      string,
    ];
    expect(strings.join("?")).toContain("pg_advisory_xact_lock(hashtext(");
    expect(key).toBe(`ledger:${COMPANY}`);
    expect(db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.share.count.mock.invocationCallOrder[0] ?? 0,
    );
  });

  test("before securities, a currency change moves seeded classes too", async () => {
    const { tx, db } = fakeDb();
    await updateCorporateStructure(
      tx,
      COMPANY,
      input({ functionalCurrency: "USD" }),
      actor,
    );
    expect(db.shareClass.updateMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY },
      data: { currency: "USD" },
    });
    const same = fakeDb();
    await updateCorporateStructure(same.tx, COMPANY, input(), actor);
    expect(same.db.shareClass.updateMany).not.toHaveBeenCalled();
  });

  test("ownership '60.0' vs stored '60' is not a change", async () => {
    const { tx, db } = fakeDb({ parentCompanyId: "p1" });
    db.company.findUniqueOrThrow.mockResolvedValue({
      id: COMPANY,
      name: "Sub Ltda",
      parentCompanyId: "p1",
      ownershipPct: "0.6",
    } as never);
    await updateCorporateStructure(
      tx,
      COMPANY,
      input({ parentCompanyId: "p1", parentOwnershipPercent: "60.0" }),
      actor,
    );
    const [entry] = auditCreate.mock.calls[0] ?? [];
    expect(entry.summary).not.toContain("parentOwnershipPercent");
    expect(entry.summary).toContain("no changes");
  });
});

describe("hasSecuritiesOrLedger", () => {
  test("true when any share, security or ledger row exists", async () => {
    expect(await hasSecuritiesOrLedger(fakeDb().tx, COMPANY)).toBe(false);
    expect(
      await hasSecuritiesOrLedger(fakeDb({ securities: 1 }).tx, COMPANY),
    ).toBe(true);
  });
});
