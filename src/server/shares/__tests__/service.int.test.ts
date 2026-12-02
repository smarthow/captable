import type { TPrisma } from "@/server/db";
import {
  TEST_DATABASE_URL,
  createCompany,
  createMember,
  createTestDb,
} from "@/server/oauth/__tests__/fixtures";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as Service from "../service";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));

describe.skipIf(!TEST_DATABASE_URL)("share service (integration)", () => {
  let db: TPrisma;
  let svc: typeof Service;
  let companyA: string;
  let companyB: string;
  let admin: string;
  let noAccess: string;
  let holderA: string;
  let holderB: string;
  let classA: string;
  const uid = () => Math.random().toString(36).slice(2, 8);

  const deps = (userId: string, companyId: string) => ({
    db,
    actor: { type: "user" as const, userId },
    companyId,
    request: {
      requestIp: "test",
      userAgent: "vitest",
      actorName: "Test Admin",
    },
  });

  const shareInput = (over: Partial<Service.ShareCreateInput> = {}) => ({
    stakeholderId: holderA,
    shareClassId: classA,
    certificateId: `CS-${uid()}`,
    status: "DRAFT" as const,
    quantity: 1000,
    pricePerShare: "0.0001",
    issueDate: new Date("2025-01-10"),
    boardApprovalDate: new Date("2025-01-10"),
    ...over,
  });

  beforeAll(async () => {
    db = await createTestDb();
    svc = await import("../service");
    companyA = (await createCompany(db)).id;
    companyB = (await createCompany(db)).id;
    await db.companySettings.create({ data: { companyId: companyA } });
    admin = (await createMember(db, companyA)).user.id;
    const role = await db.customRole.create({
      data: { companyId: companyA, name: "none", permissions: [] },
    });
    noAccess = (
      await createMember(db, companyA, {
        role: "CUSTOM",
        customRoleId: role.id,
      })
    ).user.id;
    const mk = (companyId: string, name: string) =>
      db.stakeholder.create({
        data: { companyId, name, email: `${name}.${uid()}@example.test` },
      });
    holderA = (await mk(companyA, "ada")).id;
    holderB = (await mk(companyB, "beta")).id;
    classA = (
      await db.shareClass.create({
        data: {
          companyId: companyA,
          idx: 1,
          name: "Common",
          currency: "EUR",
          initialSharesAuthorized: 10_000_000n,
          boardApprovalDate: new Date("2024-01-01"),
          stockholderApprovalDate: new Date("2024-01-01"),
          votesPerShare: 1,
          parValue: "0.0001",
          pricePerShare: "0.0001",
          seniority: 1,
          liquidationPreferenceMultiple: "1",
          participationCapMultiple: "0",
        },
      })
    ).id;
  });

  afterAll(async () => db.$disconnect());

  it("a DRAFT share is a ledger mirror only (not on the cap table)", async () => {
    const { share, ledger } = await svc.createShare(
      deps(admin, companyA),
      shareInput(),
    );
    expect(share.currency).toBe("EUR"); // defaults to the share class currency
    expect(ledger.status).toBe("DRAFT");
    const row = await db.securityTransaction.findUniqueOrThrow({
      where: { id: ledger.transactionId },
    });
    expect(row).toMatchObject({
      type: "ISSUANCE",
      status: "DRAFT",
      shareId: share.id,
    });
    const audit = await db.audit.findFirst({
      where: { companyId: companyA, action: "share.created" },
    });
    expect(audit?.summary).toMatch(/^Test Admin added share/);
  });

  it("an ACTIVE share is posted to the ledger through the writer", async () => {
    const { ledger } = await svc.createShare(
      deps(admin, companyA),
      shareInput({ status: "ACTIVE", quantity: 2500 }),
    );
    expect(ledger.status).toBe("POSTED");
    const posted = await db.securityTransaction.findUniqueOrThrow({
      where: { id: ledger.transactionId },
    });
    expect(posted).toMatchObject({ status: "POSTED", type: "ISSUANCE" });
    expect(posted.quantity).toBe(2500n);
  });

  it("rejects another tenant's stakeholder and duplicate posted certificates", async () => {
    await expect(
      svc.createShare(
        deps(admin, companyA),
        shareInput({ stakeholderId: holderB }),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const certificateId = `CS-${uid()}`;
    await svc.createShare(
      deps(admin, companyA),
      shareInput({ status: "ACTIVE", certificateId }),
    );
    await expect(
      svc.createShare(
        deps(admin, companyA),
        shareInput({ status: "ACTIVE", certificateId }),
      ),
    ).rejects.toThrow();
  });

  it("authorizes on the securities subject (authorize inside)", async () => {
    const before = await db.share.count({ where: { companyId: companyA } });
    await expect(
      svc.createShare(deps(noAccess, companyA), shareInput()),
    ).rejects.toThrow(/Not allowed/);
    expect(await db.share.count({ where: { companyId: companyA } })).toBe(
      before,
    );
  });
});
