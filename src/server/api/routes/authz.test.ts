import { OpenAPIHono } from "@hono/zod-openapi";
import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * REST authorization: each endpoint runs with an allowed and a denied role.
 * Real routes and handlers; auth middleware, authorize() and the DB mocked.
 */

const state = vi.hoisted(() => ({
  membership: { userId: "u_1", companyId: "co_a", memberId: "m_1" } as {
    userId: string;
    companyId?: string;
    memberId?: string;
  },
  /** Companies where the actor's role grants everything; others deny. */
  allowedCompanies: new Set<string>(),
}));

const { authorize } = vi.hoisted(() => ({
  authorize: vi.fn(
    async (
      _actor: unknown,
      _subject: string,
      _action: string,
      companyId: string,
    ) =>
      state.allowedCompanies.has(companyId)
        ? { allowed: true }
        : { allowed: false, reason: "role" },
  ),
}));

const { setSession } = vi.hoisted(() => ({
  setSession:
    () =>
    async (
      c: { set: (key: string, value: unknown) => void },
      next: () => Promise<void>,
    ) => {
      c.set("session", { membership: state.membership });
      await next();
    },
}));

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/lib/rbac/authorize", () => ({
  authorize,
  assertAuthorized: vi.fn(),
  ForbiddenError: class ForbiddenError extends Error {},
}));
vi.mock("@/lib/rbac/access-control", () => ({}));
vi.mock("@/server/transactions/issuance-sync", () => ({}));
vi.mock("@/server/api/middlewares/bearer-token", () => ({
  accessTokenAuthMiddleware: () => setSession(),
}));
vi.mock("@/server/api/middlewares/session-token", () => ({
  sessionCookieAuthMiddleware: () => setSession(),
}));

import { handleError } from "@/server/api/error";
import { registerCompanyRoutes } from "./company";
import { registerShareRoutes } from "./share";
import { registerStakeholderRoutes } from "./stakeholder";

function makeDb() {
  const emptyPage = {
    withCursor: vi.fn().mockResolvedValue([[], { hasNextPage: false }]),
  };
  const db = {
    member: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ companyId: "co_a" }, { companyId: "co_b" }]),
    },
    company: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirstOrThrow: vi
        .fn()
        .mockResolvedValue({ id: "co_a", name: "Fictional Co" }),
    },
    share: {
      paginate: vi.fn().mockReturnValue(emptyPage),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    stakeholder: {
      paginate: vi.fn().mockReturnValue(emptyPage),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) =>
    fn(db),
  );
  return db;
}

let db: ReturnType<typeof makeDb>;

function app() {
  const api = new OpenAPIHono();
  api.use("*", async (c, next) => {
    c.set("services", {
      db,
      audit: { create: vi.fn() },
      client: { requestIp: "127.0.0.1", userAgent: "vitest" },
    } as never);
    await next();
  });
  api.onError(handleError);
  registerCompanyRoutes(api as never);
  registerShareRoutes(api as never);
  registerStakeholderRoutes(api as never);
  return api;
}

const call = (method: string, path: string) =>
  app().request(path, {
    method,
    headers: { authorization: "Bearer api_test_token" },
  });

beforeEach(() => {
  db = makeDb();
  authorize.mockClear();
  state.membership = { userId: "u_1", companyId: "co_a", memberId: "m_1" };
  state.allowedCompanies = new Set(["co_a"]);
});

const lastAuthorize = () => authorize.mock.calls.at(-1)?.slice(1, 4);

describe("GET /v1/companies", () => {
  test("returns only companies where company:read is allowed", async () => {
    state.membership = { userId: "u_1" };
    const res = await call("GET", "/v1/companies");
    expect(res.status).toBe(200);
    expect(db.company.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["co_a"] } },
    });
    expect(authorize.mock.calls.map((c) => c.slice(1, 4))).toEqual([
      ["company", "read", "co_a"],
      ["company", "read", "co_b"],
    ]);
  });

  test("denied everywhere → empty list", async () => {
    state.membership = { userId: "u_1" };
    state.allowedCompanies = new Set();
    await call("GET", "/v1/companies");
    expect(db.company.findMany).toHaveBeenCalledWith({
      where: { id: { in: [] } },
    });
  });
});

describe("GET /v1/companies/{id}", () => {
  test("allowed: company:read on the requested company", async () => {
    state.membership = { userId: "u_1" };
    const res = await call("GET", "/v1/companies/co_a");
    expect(res.status).toBe(200);
    expect(lastAuthorize()).toEqual(["company", "read", "co_a"]);
    expect(db.company.findFirstOrThrow).toHaveBeenCalledWith({
      where: { id: "co_a" },
    });
  });

  test("denied (e.g. not a member) → 403, nothing read", async () => {
    state.membership = { userId: "u_1" };
    const res = await call("GET", "/v1/companies/co_b");
    expect(res.status).toBe(403);
    expect(db.company.findFirstOrThrow).not.toHaveBeenCalled();
  });
});

describe.each([
  ["GET", "/v1/co_a/shares", "securities", "read", () => db.share.paginate],
  [
    "GET",
    "/v1/co_a/shares/sh_1",
    "securities",
    "read",
    () => db.share.findUnique,
  ],
  [
    "GET",
    "/v1/co_a/stakeholders",
    "stakeholder",
    "read",
    () => db.stakeholder.paginate,
  ],
  [
    "GET",
    "/v1/co_a/stakeholders/st_1",
    "stakeholder",
    "read",
    () => db.stakeholder.findUnique,
  ],
  [
    "DELETE",
    "/v1/co_a/stakeholders/st_1",
    "stakeholder",
    "delete",
    () => db.stakeholder.findUnique,
  ],
] as const)("%s %s", (method, path, subject, action, query) => {
  test(`allowed: ${subject}:${action}`, async () => {
    const res = await call(method, path);
    // Single-record routes answer 404 here (the DB mock returns nothing):
    // authorization passed and the company-scoped query ran.
    expect([200, 404]).toContain(res.status);
    expect(lastAuthorize()).toEqual([subject, action, "co_a"]);
    expect(query()).toHaveBeenCalled();
  });

  test("denied role → 403, no data read", async () => {
    state.allowedCompanies = new Set();
    const res = await call(method, path);
    expect(res.status).toBe(403);
    expect(query()).not.toHaveBeenCalled();
  });

  test("membership of another company than the path → 403", async () => {
    state.membership = { userId: "u_1", companyId: "co_b", memberId: "m_2" };
    state.allowedCompanies = new Set(["co_a", "co_b"]);
    const res = await call(method, path);
    expect(res.status).toBe(403);
    expect(query()).not.toHaveBeenCalled();
  });
});
