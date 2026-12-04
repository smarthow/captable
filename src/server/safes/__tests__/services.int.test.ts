import type { TPrisma } from "@/server/db";
import {
  TEST_DATABASE_URL,
  createCompany,
  createMember,
  createTestDb,
} from "@/server/oauth/__tests__/fixtures";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as OptionService from "../../options/service";
import type * as SafeService from "../service";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));

describe.skipIf(!TEST_DATABASE_URL)(
  "SAFE and option services (integration)",
  () => {
    let db: TPrisma;
    let safes: typeof SafeService;
    let options: typeof OptionService;
    let companyA: string;
    let companyB: string;
    let admin: string;
    let noAccess: string;
    let holderA: string;
    let holderB: string;
    let planA: string;
    let planB: string;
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
    const safeInput = (over: Partial<SafeService.SafeCreateInput> = {}) => ({
      stakeholderId: holderA,
      capital: "250000",
      currency: "USD",
      valuationCap: "5000000",
      issueDate: new Date("2025-03-01"),
      boardApprovalDate: new Date("2025-03-01"),
      ...over,
    });
    const optionInput = (
      over: Partial<OptionService.OptionCreateInput> = {},
    ) => ({
      stakeholderId: holderA,
      equityPlanId: planA,
      grantId: `ES-${uid()}`,
      quantity: 4800,
      exercisePrice: "0.10",
      type: "ISO" as const,
      status: "DRAFT" as const,
      cliffMonths: 12,
      vestingMonths: 48,
      issueDate: new Date("2025-04-01"),
      expirationDate: new Date("2035-04-01"),
      vestingStartDate: new Date("2025-04-01"),
      boardApprovalDate: new Date("2025-04-01"),
      rule144Date: new Date("2025-04-01"),
      ...over,
    });

    async function planFor(companyId: string) {
      const cls = await db.shareClass.create({
        data: {
          companyId,
          idx: 1,
          name: "Common",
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
      });
      return (
        await db.equityPlan.create({
          data: {
            companyId,
            shareClassId: cls.id,
            name: "2025 Plan",
            boardApprovalDate: new Date("2024-06-01"),
            initialSharesReserved: 1_000_000n,
            defaultCancellatonBehavior: "RETURN_TO_POOL",
          },
        })
      ).id;
    }

    beforeAll(async () => {
      db = await createTestDb();
      safes = await import("../service");
      options = await import("../../options/service");
      companyA = (await createCompany(db)).id;
      companyB = (await createCompany(db)).id;
      for (const c of [companyA, companyB]) {
        await db.companySettings.create({ data: { companyId: c } });
      }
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
      holderA = (await mk(companyA, "angel")).id;
      holderB = (await mk(companyB, "other")).id;
      planA = await planFor(companyA);
      planB = await planFor(companyB);
    });

    afterAll(async () => db.$disconnect());

    it("createSafe: DRAFT SAFE gets a DRAFT ISSUANCE mirror, audited", async () => {
      const safe = await safes.createSafe(deps(admin, companyA), safeInput(), {
        action: "safe.imported",
        summary: "Test Admin imported existing SAFEs.",
      });
      expect(safe.status).toBe("DRAFT");
      const row = await db.securityTransaction.findFirstOrThrow({
        where: { safeId: safe.id, type: "ISSUANCE" },
      });
      expect(row.status).toBe("DRAFT");
      expect(
        await db.audit.count({
          where: { companyId: companyA, action: "safe.imported" },
        }),
      ).toBeGreaterThan(0);
    });

    it("createSafe: tenant check and authorization", async () => {
      await expect(
        safes.createSafe(
          deps(admin, companyA),
          safeInput({ stakeholderId: holderB }),
          {
            action: "safe.imported",
            summary: "x",
          },
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      const before = await db.safe.count({ where: { companyId: companyA } });
      await expect(
        safes.createSafe(deps(noAccess, companyA), safeInput(), {
          action: "safe.imported",
          summary: "x",
        }),
      ).rejects.toThrow(/Not allowed/);
      expect(await db.safe.count({ where: { companyId: companyA } })).toBe(
        before,
      );
    });

    it("createOption: DRAFT grant mirrored; foreign plan/holder rejected", async () => {
      const option = await options.createOption(
        deps(admin, companyA),
        optionInput(),
      );
      const row = await db.securityTransaction.findFirstOrThrow({
        where: { optionId: option.id, type: "ISSUANCE" },
      });
      expect(row.status).toBe("DRAFT");
      await expect(
        options.createOption(
          deps(admin, companyA),
          optionInput({ equityPlanId: planB }),
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        options.createOption(
          deps(admin, companyA),
          optionInput({ stakeholderId: holderB }),
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });
  },
);
