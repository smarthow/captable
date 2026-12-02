import { fullyDilutedFixture } from "@/lib/captable-view/__fixtures__/captable-view";
import type { CapTableViewModel } from "@/lib/captable-view/types";
import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/server/auth", () => ({ getServerAuthSession: vi.fn() }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/lib/rbac/access-control", () => ({
  getPermissions: vi.fn(),
  checkAccessControlMembership: vi.fn(),
}));

const { createCaptableRouter } = await import("./router");
type Deps = Parameters<typeof createCaptableRouter>[0];

const session = {
  expires: "2099-01-01T00:00:00.000Z",
  user: {
    id: "user_1",
    name: "Test Member",
    email: "member@example.test",
    companyId: "company_fixture",
    memberId: "member_1",
    companyPublicId: "pub_1",
  },
};

const makeDeps = (overrides: Partial<Deps> = {}) => {
  const mocks = {
    authorizeRead: vi.fn<Parameters<Deps["authorizeRead"]>, Promise<void>>(() =>
      Promise.resolve(),
    ),
    loadView: vi.fn<Parameters<Deps["loadView"]>, Promise<CapTableViewModel>>(
      ({ asOf, mode }) =>
        Promise.resolve({ ...fullyDilutedFixture, asOf, mode }),
    ),
    auditExport: vi.fn<Parameters<Deps["auditExport"]>, Promise<void>>(() =>
      Promise.resolve(),
    ),
    today: vi.fn(() => "2026-12-01"),
  };
  // Overrides in these tests are always vi.fn mocks too.
  return { ...mocks, ...overrides } as typeof mocks;
};

const callerFor = (deps: Deps, withSession = true) =>
  createCaptableRouter(deps).createCaller({
    db: {} as never,
    session: (withSession ? session : null) as never,
    requestIp: "127.0.0.1",
    userAgent: "vitest",
    headers: new Headers(),
  });

describe("captable router", () => {
  let deps: ReturnType<typeof makeDeps>;

  beforeEach(() => {
    deps = makeDeps();
  });

  test("get authorizes captable:read for the session company before loading", async () => {
    const view = await callerFor(deps).get({
      mode: "outstanding",
      asOf: "2026-06-30",
    });

    expect(deps.authorizeRead).toHaveBeenCalledWith(
      expect.objectContaining({
        session: expect.objectContaining({ user: session.user }),
      }),
      "company_fixture",
    );
    expect(deps.loadView).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: "company_fixture",
        asOf: "2026-06-30",
        mode: "outstanding",
      }),
    );
    expect(deps.authorizeRead.mock.invocationCallOrder[0]).toBeLessThan(
      deps.loadView.mock.invocationCallOrder[0] ?? 0,
    );
    expect(view.mode).toBe("outstanding");
  });

  test("defaults to fully diluted as of today", async () => {
    await callerFor(deps).get({});

    expect(deps.loadView).toHaveBeenCalledWith(
      expect.objectContaining({ asOf: "2026-12-01", mode: "fully-diluted" }),
    );
  });

  test("denied actors never reach the engine", async () => {
    deps = makeDeps({
      authorizeRead: vi.fn(() =>
        Promise.reject(new TRPCError({ code: "FORBIDDEN" })),
      ),
    });

    await expect(callerFor(deps).get({})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(callerFor(deps).exportCsv({})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(deps.loadView).not.toHaveBeenCalled();
    expect(deps.auditExport).not.toHaveBeenCalled();
  });

  test("unauthenticated calls are rejected", async () => {
    await expect(callerFor(deps, false).get({})).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(deps.authorizeRead).not.toHaveBeenCalled();
  });

  test("rejects invalid input", async () => {
    await expect(
      callerFor(deps).get({ asOf: "2026-02-30" }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      callerFor(deps).get({ mode: "as-converted" as never }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(deps.loadView).not.toHaveBeenCalled();
  });

  test("exportCsv returns the CSV and records an audit entry", async () => {
    const result = await callerFor(deps).exportCsv({
      mode: "fully-diluted",
      asOf: "2026-11-30",
    });

    expect(result.filename).toBe("captable-fully-diluted-2026-11-30.csv");
    expect(result.content).toContain("As of,2026-11-30");
    expect(result.content).toContain("Ada Placeholder,Founder,4000000");
    expect(deps.auditExport).toHaveBeenCalledWith(expect.anything(), {
      companyId: "company_fixture",
      asOf: "2026-11-30",
      mode: "fully-diluted",
    });
  });

  test("exportCsv fails (and does not return data) if auditing fails", async () => {
    deps = makeDeps({
      auditExport: vi.fn(() => Promise.reject(new Error("audit down"))),
    });

    await expect(callerFor(deps).exportCsv({})).rejects.toThrow();
  });
});
