import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";

// Route modules are imported for their route configs only; stub everything
// that would touch auth, the database or the ledger.
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/audit", () => ({ Audit: { create: vi.fn() } }));
vi.mock("@/lib/rbac/authorize", () => ({
  authorize: vi.fn(),
  assertAuthorized: vi.fn(),
  ForbiddenError: class ForbiddenError extends Error {},
}));
vi.mock("@/lib/rbac/access-control", () => ({}));
vi.mock("@/server/transactions/issuance-sync", () => ({}));
vi.mock("@/server/api/middlewares/bearer-token", () => ({
  accessTokenAuthMiddleware: () => async () => undefined,
}));
vi.mock("@/server/api/middlewares/session-token", () => ({
  sessionCookieAuthMiddleware: () => async () => undefined,
}));

import type { PublicAPI } from "@/server/api/hono";
import { registerCompanyRoutes } from "./company";
import { registerShareRoutes } from "./share";
import { registerStakeholderRoutes } from "./stakeholder";

type RecordedRoute = { method: string; path: string; name: string };

/** Capture `api.openapi(route, handler)` calls, in registration order. */
function record(
  register: (api: PublicAPI) => void,
  group: string,
): RecordedRoute[] {
  const routes: RecordedRoute[] = [];
  register({
    openapi: (route: { method: string; path: string }) => {
      routes.push({
        method: route.method.toUpperCase(),
        path: route.path,
        name: `${group} ${route.method.toUpperCase()} ${route.path}`,
      });
    },
  } as unknown as PublicAPI);
  return routes;
}

/** Same order as src/server/api/index.ts. */
const routes = [
  ...record(registerCompanyRoutes, "company"),
  ...record(registerShareRoutes, "share"),
  ...record(registerStakeholderRoutes, "stakeholder"),
];

/** Hono app with the real paths, in the real order, and stub handlers. */
function routingApp() {
  const app = new Hono();
  for (const r of routes) {
    const honoPath = r.path.replace(/\{(\w+)\}/g, ":$1");
    app.on(r.method, honoPath, (c) => c.text(r.name));
  }
  return app;
}

describe("REST route table", () => {
  test("every method + path is registered once (no route shadows another)", () => {
    const keys = routes.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("PATCH /shares/{id} is served by the share handler", async () => {
    const res = await routingApp().request("/v1/co_1/shares/share_1", {
      method: "PATCH",
    });
    expect(await res.text()).toBe("share PATCH /v1/{companyId}/shares/{id}");
  });

  test("PATCH /stakeholders/{id} is served by the stakeholder handler", async () => {
    const res = await routingApp().request("/v1/co_1/stakeholders/sh_1", {
      method: "PATCH",
    });
    expect(await res.text()).toBe(
      "stakeholder PATCH /v1/{companyId}/stakeholders/{id}",
    );
  });

  test("share routes live under /shares", () => {
    for (const r of routes.filter((x) => x.name.startsWith("share "))) {
      expect(r.path).toMatch(/^\/v1\/\{companyId\}\/shares(\/\{id\})?$/);
    }
  });
});
