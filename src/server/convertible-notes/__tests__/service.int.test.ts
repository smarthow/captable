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

describe.skipIf(!TEST_DATABASE_URL)(
  "convertible-note service (integration)",
  () => {
    let db: TPrisma;
    let svc: typeof Service;
    let companyA: string;
    let admin: string;
    let noAccess: string;
    let holderA: string;
    let holderB: string;
    let templateCode: string;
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
    // Callers pass W6's parsed form schema output (defaults, percent → fraction).
    let parse: (v: unknown) => never;
    const note = (over: Record<string, unknown> = {}) =>
      parse({
        instrumentTemplateCode: templateCode,
        stakeholderId: holderA,
        capital: "100000",
        currency: "USD",
        mfn: false,
        issueDate: "2025-02-01",
        boardApprovalDate: "2025-02-01",
        ...over,
      });

    beforeAll(async () => {
      db = await createTestDb();
      svc = await import("../service");
      const { ZodConvertibleNoteFieldsSchema } = await import(
        "@/trpc/routers/convertible-note/schema"
      );
      parse = (v) => ZodConvertibleNoteFieldsSchema.parse(v) as never;
      companyA = (await createCompany(db)).id;
      const companyB = (await createCompany(db)).id;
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
      holderA = (
        await db.stakeholder.create({
          data: {
            companyId: companyA,
            name: "Angel",
            email: `angel.${uid()}@example.test`,
          },
        })
      ).id;
      holderB = (
        await db.stakeholder.create({
          data: {
            companyId: companyB,
            name: "Other",
            email: `other.${uid()}@example.test`,
          },
        })
      ).id;
      const { getNoteTemplateOptions } = await import(
        "@/trpc/routers/convertible-note/helpers"
      );
      const options = await getNoteTemplateOptions(db, companyA);
      templateCode = options[0]?.code ?? "";
      expect(templateCode).not.toBe("");
    });

    afterAll(async () => db.$disconnect());

    it("creates a DRAFT note with a CN- id, audited, and nothing on the ledger", async () => {
      const created = await svc.createConvertibleNote(deps(admin, companyA), {
        note: note(),
      });
      expect(created.publicId).toMatch(/^CN-\d+/);
      const row = await db.convertibleNote.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row).toMatchObject({ status: "DRAFT", companyId: companyA });
      expect(
        await db.securityTransaction.count({
          where: { convertibleNoteId: created.id },
        }),
      ).toBe(0);
      const audit = await db.audit.findFirstOrThrow({
        where: { companyId: companyA, action: "convertibleNote.created" },
      });
      expect(audit.summary).toMatch(/^Test Admin created convertible note CN-/);
    });

    it("rejects unknown templates and other tenants' stakeholders", async () => {
      await expect(
        svc.createConvertibleNote(deps(admin, companyA), {
          note: note({ instrumentTemplateCode: "NOT_A_TEMPLATE" }),
        }),
      ).rejects.toThrow();
      await expect(
        svc.createConvertibleNote(deps(admin, companyA), {
          note: note({ stakeholderId: holderB }),
        }),
      ).rejects.toThrow();
    });

    it("authorizes fundraise:create inside the service", async () => {
      const before = await db.convertibleNote.count({
        where: { companyId: companyA },
      });
      await expect(
        svc.createConvertibleNote(deps(noAccess, companyA), {
          note: note(),
        }),
      ).rejects.toThrow(/Not allowed/);
      expect(
        await db.convertibleNote.count({ where: { companyId: companyA } }),
      ).toBe(before);
    });
  },
);
