import type { TPrisma } from "@/server/db";
import {
  TEST_DATABASE_URL,
  createCompany,
  createMember,
  createTestDb,
} from "@/server/oauth/__tests__/fixtures";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type * as Service from "../service";

// authorize() → access-control.ts uses React's server-only cache().
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));

describe.skipIf(!TEST_DATABASE_URL)("stakeholder service (integration)", () => {
  let db: TPrisma;
  let svc: typeof Service;
  let companyA: string;
  let companyB: string;
  let admin: string;
  let noAccess: string;
  const uid = () => Math.random().toString(36).slice(2);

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

  beforeAll(async () => {
    db = await createTestDb();
    svc = await import("../service");
    companyA = (await createCompany(db)).id;
    companyB = (await createCompany(db)).id;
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
  });

  afterAll(async () => db.$disconnect());

  it("creates stakeholders with one audit row per created id", async () => {
    const created = await svc.createStakeholders(deps(admin, companyA), [
      { name: "Ada", email: `ada.${uid()}@example.test` },
      { name: "Grace", email: `grace.${uid()}@example.test` },
    ]);
    expect(created).toHaveLength(2);
    const audits = await db.audit.findMany({
      where: { companyId: companyA, action: "stakeholder.added" },
    });
    const targets = audits.flatMap((a) =>
      (a.target as Array<{ id: string }>).map((t) => t.id),
    );
    for (const s of created) expect(targets).toContain(s.id);
    expect(audits.some((a) => a.summary?.startsWith("Test Admin added"))).toBe(
      true,
    );
  });

  it("skipDuplicates skips existing emails; without it the batch fails", async () => {
    const email = `dup.${uid()}@example.test`;
    await svc.createStakeholders(deps(admin, companyA), [
      { name: "One", email },
    ]);
    const skipped = await svc.createStakeholders(
      deps(admin, companyA),
      [
        { name: "Again", email },
        { name: "New", email: `new.${uid()}@example.test` },
      ],
      { skipDuplicates: true },
    );
    expect(skipped.map((s) => s.name)).toEqual(["New"]);
    await expect(
      svc.createStakeholders(deps(admin, companyA), [{ name: "Again", email }]),
    ).rejects.toThrow();
  });

  it("update is scoped to the company (another tenant's id is NOT_FOUND)", async () => {
    const [foreign] = await svc.createStakeholders(
      deps((await createMember(db, companyB)).user.id, companyB),
      [{ name: "Beta", email: `beta.${uid()}@example.test` }],
    );
    await expect(
      svc.updateStakeholder(deps(admin, companyA), foreign?.id ?? "", {
        name: "Hijacked",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const still = await db.stakeholder.findUniqueOrThrow({
      where: { id: foreign?.id },
    });
    expect(still.name).toBe("Beta");
  });

  it("refuses members whose role lacks stakeholder permissions (authorize inside)", async () => {
    const before = await db.stakeholder.count({
      where: { companyId: companyA },
    });
    await expect(
      svc.createStakeholders(deps(noAccess, companyA), [
        { name: "Nope", email: `nope.${uid()}@example.test` },
      ]),
    ).rejects.toThrow(/Not allowed/);
    expect(await db.stakeholder.count({ where: { companyId: companyA } })).toBe(
      before,
    );
  });
});
