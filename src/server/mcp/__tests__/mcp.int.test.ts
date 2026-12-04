import { OAUTH_SCOPE_NAMES } from "@/lib/oauth/scopes";
import type { TPrisma } from "@/server/db";
import {
  TEST_DATABASE_URL,
  createCompany,
  createMember,
  createTestDb,
  formRequest,
  jsonRequest,
  pkcePair,
  testConfig,
} from "@/server/oauth/__tests__/fixtures";
import {
  approveAuthorization,
  validateAuthorizationRequest,
} from "@/server/oauth/authorize";
import { handleRegister, handleToken } from "@/server/oauth/handlers";
import { RateLimiter } from "@/server/oauth/rate-limit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { handleMcpRequest as HandleMcpRequest } from "../http";
import { TOOLS } from "../tools";

// authorize() → access-control.ts calls React's server-only `cache()` at module
// load; outside a React server request it is just memoization, so use identity.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));

const REDIRECT = "https://client.example/callback";

/** Role fixtures: name → (custom role permissions | ADMIN). */
const ROLES = {
  admin: "ADMIN",
  stakeholderReader: [{ subject: "stakeholder", actions: ["read"] }],
  companyReader: [{ subject: "company", actions: ["read"] }], // grants no MCP tool today
  noAccess: [],
} as const;
type RoleName = keyof typeof ROLES;

describe.skipIf(!TEST_DATABASE_URL)("MCP endpoint (integration)", () => {
  let db: TPrisma;
  let handleMcpRequest: typeof HandleMcpRequest;
  let clientId: string;
  let companyA: string;
  let companyB: string;
  let stakeholderA: string;
  let stakeholderB: string;
  let txA: string;
  let shareClassA: string;
  let noteTemplateA: string;
  let txB: string;
  let safeA: string;
  const members: Record<RoleName, string> = {} as Record<RoleName, string>;
  const deps = () => ({
    db,
    config: testConfig,
    rateLimiter: new RateLimiter(10_000, 60_000),
  });

  let tokenSeq = 1;
  async function tokenFor(
    userId: string,
    companyId: string,
    scopes: readonly string[],
  ) {
    const { verifier, challenge } = pkcePair();
    const v = await validateAuthorizationRequest(
      db,
      testConfig,
      new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: scopes.join(" "),
        resource: testConfig.mcpResource,
      }),
    );
    if (!v.ok) throw new Error("authorize failed");
    // Separate grants per scope set: use a fresh client per call would be heavy; re-consent updates scopes.
    const { redirectUrl } = await approveAuthorization(db, testConfig, {
      request: v.request,
      userId,
      companyId,
      approvedScopes: [...scopes],
    });
    const code = new URL(redirectUrl).searchParams.get("code") as string;
    const res = await handleToken(
      { db, config: testConfig },
      formRequest(
        "/api/oauth/token",
        {
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
          redirect_uri: REDIRECT,
          client_id: clientId,
        },
        // The suite mints >120 tokens/min; a distinct client address per
        // request keeps the (correct) per-IP token-endpoint limit out of it.
        { "x-forwarded-for": `10.9.${tokenSeq >> 8}.${tokenSeq++ & 255}` },
      ),
    );
    const json = (await res.json()) as { access_token?: string };
    if (!json.access_token)
      throw new Error(`token exchange failed: ${JSON.stringify(json)}`);
    return json.access_token;
  }

  async function rpc(
    token: string | null,
    method: string,
    params: unknown = {},
  ) {
    const res = await handleMcpRequest(
      deps(),
      new Request(testConfig.mcpResource, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      body: text ? JSON.parse(text) : null,
    };
  }

  const callTool = (token: string, name: string, args: unknown = {}) =>
    rpc(token, "tools/call", { name, arguments: args });

  beforeAll(async () => {
    db = await createTestDb();
    // Loaded lazily: the handler pulls in the MCP SDK, Prisma and the app's
    // authorize() chain, none of which should load when this suite is skipped.
    ({ handleMcpRequest } = await import("../http"));
    const reg = await handleRegister(
      { db, config: testConfig },
      jsonRequest("/api/oauth/register", {
        client_name: "MCP test",
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      }),
    );
    clientId = ((await reg.json()) as { client_id: string }).client_id;

    companyA = (await createCompany(db, "Alpha Test Co")).id;
    companyB = (await createCompany(db, "Beta Test Co")).id;
    const mk = (companyId: string, name: string) =>
      db.stakeholder.create({
        data: {
          companyId,
          name,
          email: `${name.toLowerCase().replace(/\s/g, ".")}.${Math.random()
            .toString(36)
            .slice(2)}@example.test`,
        },
      });
    stakeholderA = (await mk(companyA, "Ada Founder")).id;
    await mk(companyA, "Grace Investor");
    await mk(companyA, "Linus Advisor");
    stakeholderB = (await mk(companyB, "Beta Secret")).id;

    for (const [name, perms] of Object.entries(ROLES) as [
      RoleName,
      (typeof ROLES)[RoleName],
    ][]) {
      if (perms === "ADMIN") {
        members[name] = (await createMember(db, companyA)).user.id;
      } else {
        const role = await db.customRole.create({
          data: {
            companyId: companyA,
            name,
            permissions: perms as unknown as object[],
          },
        });
        members[name] = (
          await createMember(db, companyA, {
            role: "CUSTOM",
            customRoleId: role.id,
          })
        ).user.id;
      }
    }
    // Seeded last (hooks run in parallel in vitest 1.x; keep one beforeAll).
    const adminB = (await createMember(db, companyB)).user.id;
    txA = await seedIssuance(companyA, members.admin, stakeholderA, 4_000_000n);
    txB = await seedIssuance(companyB, adminB, stakeholderB, 1_000_000n);
    safeA = await seedSafe(companyA, members.admin);
    shareClassA = (
      await db.shareClass.findFirstOrThrow({ where: { companyId: companyA } })
    ).id;
    const { getNoteTemplateOptions } = await import(
      "@/trpc/routers/convertible-note/helpers"
    );
    noteTemplateA = (await getNoteTemplateOptions(db, companyA))[0]?.code ?? "";
  });

  /** Posts a real issuance through the shared ledger writer (W7). */
  async function seedIssuance(
    companyId: string,
    actorUserId: string,
    stakeholderId: string,
    quantity: bigint,
  ) {
    const { postIssuance } = await import(
      "@/server/transactions/ledger-writer"
    );
    await db.companySettings.upsert({
      where: { companyId },
      create: { companyId },
      update: {},
    });
    const idx = (await db.shareClass.count({ where: { companyId } })) + 1;
    const shareClass = await db.shareClass.create({
      data: {
        companyId,
        idx,
        name: `Common ${idx}`,
        initialSharesAuthorized: 10_000_000n,
        boardApprovalDate: new Date("2024-01-01"),
        stockholderApprovalDate: new Date("2024-01-01"),
        votesPerShare: 1,
        parValue: "0.00001",
        pricePerShare: "0.00001",
        seniority: 1,
        liquidationPreferenceMultiple: "1",
        participationCapMultiple: "0",
      },
    });
    const { transactionId } = await db.$transaction((tx) =>
      postIssuance(tx, {
        companyId,
        actorUserId,
        via: "test",
        stakeholderId,
        shareClassId: shareClass.id,
        quantity,
        pricePerShare: "0.00001",
        currency: "USD",
        effectiveDate: new Date("2025-01-15"),
      }),
    );
    return transactionId;
  }

  /** Post-money SAFE ($500k, $5M cap) posted through issueConvertible. */
  async function seedSafe(companyId: string, actorUserId: string) {
    const { issueConvertible } = await import(
      "@/server/transactions/ledger-writer"
    );
    const investor = await db.stakeholder.create({
      data: {
        companyId,
        name: "Seed Angel",
        email: `angel.${Math.random().toString(36).slice(2)}@example.test`,
      },
    });
    const safe = await db.safe.create({
      data: {
        companyId,
        stakeholderId: investor.id,
        publicId: `SAFE-${Math.random().toString(36).slice(2, 6)}`,
        type: "POST_MONEY",
        status: "ACTIVE",
        capital: "500000",
        currency: "USD",
        valuationCap: "5000000",
        issueDate: new Date("2025-03-01"),
        boardApprovalDate: new Date("2025-03-01"),
      },
    });
    await db.$transaction((tx) =>
      issueConvertible(tx, {
        companyId,
        actorUserId,
        via: "test",
        kind: "SAFE",
        instrumentId: safe.id,
        stakeholderId: investor.id,
        currency: "USD",
        effectiveDate: new Date("2025-03-01"),
        principal: "500000",
      }),
    );
    return safe.id;
  }

  afterAll(async () => db.$disconnect());

  describe("authentication", () => {
    it("returns 401 with resource_metadata when no token is sent", async () => {
      const { status, headers } = await rpc(null, "tools/list");
      expect(status).toBe(401);
      const h = headers.get("www-authenticate") ?? "";
      expect(h).toMatch(/^Bearer /);
      expect(h).toContain(
        `resource_metadata="${testConfig.issuer}/.well-known/oauth-protected-resource/api/mcp"`,
      );
      expect(h).not.toContain("invalid_token");
    });

    it("returns 401 invalid_token for garbage and for a token passed through from elsewhere", async () => {
      for (const t of ["nope", "cto_at_forged", "eyJhbGciOiJIUzI1NiJ9.e30.x"]) {
        const { status, headers } = await rpc(t, "tools/list");
        expect(status).toBe(401);
        expect(headers.get("www-authenticate")).toContain(
          'error="invalid_token"',
        );
      }
    });

    it("rejects GET (no standalone SSE stream in stateless mode)", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const res = await handleMcpRequest(
        deps(),
        new Request(testConfig.mcpResource, {
          method: "GET",
          headers: { authorization: `Bearer ${token}` },
        }),
      );
      expect(res.status).toBe(405);
    });

    it("rate limits per token", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const limiter = new RateLimiter(2, 60_000);
      const call = () =>
        handleMcpRequest(
          { db, config: testConfig, rateLimiter: limiter },
          new Request(testConfig.mcpResource, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
              authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/list",
            }),
          }),
        );
      expect((await call()).status).toBe(200);
      expect((await call()).status).toBe(200);
      const third = await call();
      expect(third.status).toBe(429);
      expect(third.headers.get("retry-after")).toBeTruthy();
    });
  });

  describe("scopes", () => {
    it("lists only tools within the token's scopes, with annotations and output schemas", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:read",
      ]);
      const { body } = await rpc(token, "tools/list");
      const names = body.result.tools
        .map((t: { name: string }) => t.name)
        .sort();
      expect(names).toEqual(["get_stakeholder", "list_stakeholders"]);
      for (const t of body.result.tools) {
        expect(t.annotations.readOnlyHint).toBe(true);
        expect(t.outputSchema.type).toBe("object");
      }
    });

    it("answers a call outside the token's scopes with 403 insufficient_scope (step-up)", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:read",
      ]);
      const { status, headers } = await callTool(token, "list_securities", {
        type: "share",
      });
      expect(status).toBe(403);
      const h = headers.get("www-authenticate") ?? "";
      expect(h).toContain('error="insufficient_scope"');
      expect(h).toContain("securities:read");
      expect(h).toContain("stakeholders:read");
    });
  });

  describe("permission matrix (tool × role × scope)", () => {
    // Generated from the tool registry, the scope list and the role fixtures.
    const cases = TOOLS.flatMap((tool) =>
      (Object.keys(ROLES) as RoleName[]).flatMap((role) =>
        [true, false].map((withScope) => ({ tool, role, withScope })),
      ),
    );

    function roleAllows(role: RoleName, subject: string, action: string) {
      const perms = ROLES[role];
      if (perms === "ADMIN") return true;
      return (
        perms as readonly { subject: string; actions: readonly string[] }[]
      ).some(
        (p) =>
          p.subject === subject &&
          (p.actions.includes(action) || p.actions.includes("*")),
      );
    }

    it.each(
      cases.map(
        (c) =>
          [
            c.tool.name,
            c.role,
            c.withScope ? "with scope" : "without scope",
            c,
          ] as const,
      ),
    )("%s / %s / %s", async (_n, _r, _s, { tool, role, withScope }) => {
      const scopes = withScope
        ? [tool.scope]
        : OAUTH_SCOPE_NAMES.filter((s) => s !== tool.scope);
      const token = await tokenFor(members[role], companyA, scopes);
      const argsByTool: Record<string, unknown> = {
        get_stakeholder: { stakeholderId: stakeholderA },
        list_securities: { type: "share" },
        get_transaction: { transactionId: txA },
        get_report: { reportId: "stakeholders", format: "csv" },
        model_round: { preMoneyValuation: "8000000", newMoney: "2000000" },
        simulate_conversion: {
          preMoneyValuation: "8000000",
          newMoney: "2000000",
        },
        save_round_scenario: {
          name: "Matrix scenario",
          model: { preMoneyValuation: "8000000", newMoney: "2000000" },
        },
        delete_round_scenario: { roundId: "does-not-exist" },
        draft_issuance: {
          stakeholderId: stakeholderA,
          shareClassId: shareClassA,
          certificateId: `MX-${Math.random().toString(36).slice(2, 10)}`,
          quantity: "1000",
          issueDate: "2026-12-01",
          boardApprovalDate: "2026-11-28",
        },
        draft_safe: {
          stakeholderId: stakeholderA,
          capital: "100000",
          valuationCap: "8000000",
          issueDate: "2026-12-01",
          boardApprovalDate: "2026-11-28",
        },
        draft_convertible_note: {
          instrumentTemplateCode: noteTemplateA,
          stakeholderId: stakeholderA,
          capital: "50000",
          issueDate: "2026-12-01",
          boardApprovalDate: "2026-11-28",
        },
        record_transaction: {
          flow: "transfer",
          shareId: "does-not-exist",
          toStakeholderId: stakeholderA,
          quantity: "1",
          effectiveDate: "2026-12-01",
          approvalDate: "2026-12-01",
        },
        create_stakeholder: {
          name: "Matrix Person",
          email: `matrix-${Math.random().toString(36).slice(2)}@example.com`,
        },
        vesting_schedule: {
          quantity: "48000",
          startDate: "2026-01-01",
          vestingMonths: 48,
          cliffMonths: 12,
        },
      };
      const args = argsByTool[tool.name] ?? {};
      const { status, body } = await callTool(token, tool.name, args);

      if (!withScope) {
        expect(status).toBe(403);
        return;
      }
      expect(status).toBe(200);
      if (roleAllows(role, tool.permission.subject, tool.permission.action)) {
        if (body.result.isError) {
          // Allowed, but a business outcome (e.g. deleting an id that doesn't
          // exist): it must never be a permission failure.
          expect(body.result.content[0].text).not.toMatch(/^forbidden:/);
        } else {
          // Contract: structuredContent matches the declared outputSchema.
          expect(() =>
            tool.output.parse(body.result.structuredContent),
          ).not.toThrow();
        }
      } else {
        expect(body.result.isError).toBe(true);
        expect(body.result.content[0].text).toMatch(/^forbidden:/);
      }
    });
  });

  describe("tenant isolation", () => {
    it("never returns another company's stakeholders", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:read",
      ]);
      const { body } = await callTool(token, "list_stakeholders", {
        limit: 100,
      });
      const names = body.result.structuredContent.items.map(
        (s: { name: string }) => s.name,
      );
      expect(names).toContain("Ada Founder");
      expect(names).not.toContain("Beta Secret");

      const other = await callTool(token, "get_stakeholder", {
        stakeholderId: stakeholderB,
      });
      expect(other.body.result.isError).toBe(true);
      expect(other.body.result.content[0].text).toMatch(/^not_found:/);
    });

    it("ignores a cursor pointing at another company's rows", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:read",
      ]);
      const cursor = Buffer.from(JSON.stringify({ id: stakeholderB })).toString(
        "base64url",
      );
      const { body } = await callTool(token, "list_stakeholders", { cursor });
      const items = body.result.structuredContent?.items ?? [];
      expect(
        items.every((s: { name: string }) => s.name !== "Beta Secret"),
      ).toBe(true);
    });

    it("binds the token to the consented company only", async () => {
      // A member of both companies who consented for A cannot read B.
      const both = await createMember(db, companyB, { userId: members.admin });
      expect(both.member.companyId).toBe(companyB);
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const { body } = await callTool(token, "get_company_settings");
      expect(body.result.structuredContent.company.id).toBe(companyA);
    });
  });

  describe("pagination", () => {
    it("walks all pages with opaque cursors", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:read",
      ]);
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 10; i++) {
        const { body } = await callTool(token, "list_stakeholders", {
          limit: 1,
          ...(cursor ? { cursor } : {}),
        });
        const { items, nextCursor } = body.result.structuredContent;
        seen.push(...items.map((s: { id: string }) => s.id));
        if (!nextCursor) break;
        cursor = nextCursor;
      }
      const total = await db.stakeholder.count({
        where: { companyId: companyA },
      });
      expect(seen).toHaveLength(total);
      expect(new Set(seen).size).toBe(total);
    });

    it("rejects a malformed cursor", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:read",
      ]);
      const { body } = await callTool(token, "list_stakeholders", {
        cursor: "%%%",
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/^invalid_argument:/);
    });
  });

  describe("membership changes", () => {
    it("a role downgrade applies to existing tokens on the next call", async () => {
      const { user, member } = await createMember(db, companyA);
      const token = await tokenFor(user.id, companyA, ["stakeholders:read"]);
      expect(
        (await callTool(token, "list_stakeholders")).body.result.isError ??
          false,
      ).toBe(false);

      const role = await db.customRole.create({
        data: { companyId: companyA, name: "none", permissions: [] },
      });
      await db.member.update({
        where: { id: member.id },
        data: { role: "CUSTOM", customRoleId: role.id },
      });
      const after = await callTool(token, "list_stakeholders");
      expect(after.body.result.isError).toBe(true);
    });

    it("a removed member's token stops working mid-session", async () => {
      const { user, member } = await createMember(db, companyA);
      const token = await tokenFor(user.id, companyA, ["stakeholders:read"]);
      expect((await callTool(token, "list_stakeholders")).status).toBe(200);
      await db.member.delete({ where: { id: member.id } });
      const { status, headers } = await callTool(token, "list_stakeholders");
      expect(status).toBe(401);
      expect(headers.get("www-authenticate")).toContain(
        "no longer an active member",
      );
    });
  });

  describe("currency", () => {
    it("returns each record's ISO 4217 currency (never null, never assumed)", async () => {
      const holder = await db.stakeholder.create({
        data: {
          companyId: companyA,
          name: "Euro Investor",
          email: `eur.${Math.random().toString(36).slice(2)}@example.test`,
        },
      });
      await db.safe.create({
        data: {
          companyId: companyA,
          stakeholderId: holder.id,
          publicId: `SAFE-EUR-${Math.random().toString(36).slice(2, 6)}`,
          capital: "250000",
          currency: "EUR",
          issueDate: new Date("2025-06-01"),
          boardApprovalDate: new Date("2025-06-01"),
        },
      });
      await db.shareClass.create({
        data: {
          companyId: companyA,
          idx: 900,
          name: "GBP Preferred",
          classType: "PREFERRED",
          currency: "GBP",
          initialSharesAuthorized: 1000n,
          boardApprovalDate: new Date("2025-01-01"),
          stockholderApprovalDate: new Date("2025-01-01"),
          votesPerShare: 1,
          parValue: "0.0001",
          pricePerShare: "1.25",
          seniority: 2,
          liquidationPreferenceMultiple: "1",
          participationCapMultiple: "0",
        },
      });

      const token = await tokenFor(members.admin, companyA, [
        "securities:read",
        "captable:read",
      ]);
      const safes = (
        await callTool(token, "list_securities", {
          type: "safe",
          stakeholderId: holder.id,
        })
      ).body.result.structuredContent;
      expect(safes.items).toHaveLength(1);
      expect(safes.items[0]).toMatchObject({
        amount: "250000",
        currency: "EUR",
      });

      const settings = (await callTool(token, "get_company_settings", {})).body
        .result.structuredContent;
      const gbp = settings.shareClasses.find(
        (c: { name: string }) => c.name === "GBP Preferred",
      );
      expect(gbp).toMatchObject({ currency: "GBP", pricePerShare: "1.25" });
    });
  });

  describe("phase 2 read tools over the shared services", () => {
    it("get_cap_table reflects ledger issuances (same engine as the app)", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const { body } = await callTool(token, "get_cap_table", {
        view: "outstanding",
      });
      const view = body.result.structuredContent;
      expect(body.result.isError ?? false).toBe(false);
      expect(view.companyId).toBe(companyA);
      expect(view.mode).toBe("outstanding");
      const ada = view.rows.find(
        (r: { stakeholderId: string }) => r.stakeholderId === stakeholderA,
      );
      expect(ada.total).toBe("4000000");
      expect(
        view.rows.some((r: { name: string }) => r.name === "Beta Secret"),
      ).toBe(false);
    });

    it("get_cap_table validates the as-of date", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const { body } = await callTool(token, "get_cap_table", {
        asOf: "31/12/2026",
      });
      expect(body.result?.isError ?? !!body.error).toBe(true);
    });

    it("list_transactions / get_transaction are tenant isolated", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "transactions:read",
      ]);
      const list = (await callTool(token, "list_transactions", {})).body.result
        .structuredContent;
      const ids = list.items.map((t: { id: string }) => t.id);
      expect(ids).toContain(txA);
      expect(ids).not.toContain(txB);
      expect(list.items[0].type).toBe("ISSUANCE");

      const own = await callTool(token, "get_transaction", {
        transactionId: txA,
      });
      expect(own.body.result.structuredContent.transaction.quantity).toBe(
        "4000000",
      );
      const foreign = await callTool(token, "get_transaction", {
        transactionId: txB,
      });
      expect(foreign.body.result.isError).toBe(true);
      expect(foreign.body.result.content[0].text).toMatch(/^not_found:/);
    });

    it("list_transactions rejects a malformed cursor", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "transactions:read",
      ]);
      const { body } = await callTool(token, "list_transactions", {
        cursor: "garbage",
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/^invalid_argument:/);
    });

    it("list_reports and get_report go through the reports runner", async () => {
      const token = await tokenFor(members.admin, companyA, ["reports:read"]);
      const list = (await callTool(token, "list_reports", {})).body.result
        .structuredContent;
      const ids = list.reports.map((r: { id: string }) => r.id);
      expect(ids).toEqual(
        expect.arrayContaining(["captable-summary", "stakeholders"]),
      );

      const { body } = await callTool(token, "get_report", {
        reportId: "stakeholders",
        format: "csv",
      });
      expect(body.result.isError ?? false).toBe(false);
      const meta = body.result.structuredContent;
      expect(meta.encoding).toBe("text");
      const resource = body.result.content.find(
        (c: { type: string }) => c.type === "resource",
      );
      expect(resource.resource.uri).toBe(meta.resourceUri);
      expect(resource.resource.text).toContain("Ada Founder");
      expect(resource.resource.text).not.toContain("Beta Secret");

      const unknown = await callTool(token, "get_report", { reportId: "nope" });
      expect(unknown.body.result.content[0].text).toMatch(/^not_found:/);
    });
  });

  describe("phase 2b simulation tools (no persistence)", () => {
    it("model_round converts the outstanding SAFE and persists nothing", async () => {
      const token = await tokenFor(members.admin, companyA, ["fundraise:read"]);
      const before = await db.fundingRound.count({
        where: { companyId: companyA },
      });
      const { body } = await callTool(token, "model_round", {
        preMoneyValuation: "8000000",
        newMoney: "2000000",
        targetPostPoolPct: "0.1",
      });
      expect(body.result.isError ?? false).toBe(false);
      const view = body.result.structuredContent;
      expect(Number(view.pricePerShare)).toBeGreaterThan(0);
      expect(
        view.rows.some((r: { kind: string }) => r.kind === "converted"),
      ).toBe(true);
      expect(view.rows.some((r: { kind: string }) => r.kind === "pool")).toBe(
        true,
      );
      expect(
        await db.fundingRound.count({ where: { companyId: companyA } }),
      ).toBe(before);
    });

    it("simulate_conversion reports the winning term per instrument", async () => {
      const token = await tokenFor(members.admin, companyA, ["fundraise:read"]);
      const { body } = await callTool(token, "simulate_conversion", {
        preMoneyValuation: "20000000",
        newMoney: "5000000",
      });
      expect(body.result.isError ?? false).toBe(false);
      const sim = body.result.structuredContent;
      expect(sim.conversions).toHaveLength(1);
      const [c] = sim.conversions;
      expect(c.instrumentId).toBe(safeA);
      expect(c.holderName).toBe("Seed Angel");
      expect(c.priceBasis).toBe("CAP"); // $5M cap well below the $20M round
      expect(BigInt(c.shares)).toBeGreaterThan(0n);

      const missing = await callTool(token, "simulate_conversion", {
        preMoneyValuation: "20000000",
        newMoney: "5000000",
        instrumentId: "nope",
      });
      expect(missing.body.result.content[0].text).toMatch(/^not_found:/);
    });

    it("vesting_schedule: 48 months, 12-month cliff", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:read",
      ]);
      const { body } = await callTool(token, "vesting_schedule", {
        quantity: "48000",
        startDate: "2026-01-01",
        vestingMonths: 48,
        cliffMonths: 12,
        asOf: "2027-01-01",
      });
      const v = body.result.structuredContent;
      expect(v.vestedAsOf).toBe("12000");
      expect(v.unvestedAsOf).toBe("36000");
      expect(v.events).toHaveLength(37);
      expect(v.events.at(-1).cumulative).toBe("48000");
    });

    it("list_rounds and input validation", async () => {
      const token = await tokenFor(members.admin, companyA, ["fundraise:read"]);
      const rounds = await callTool(token, "list_rounds", {});
      expect(Array.isArray(rounds.body.result.structuredContent.rounds)).toBe(
        true,
      );
      const bad = await callTool(token, "model_round", {
        preMoneyValuation: "8000000",
        newMoney: "2000000",
        targetPostPoolPct: "0.1",
        investors: [
          { stakeholderId: stakeholderA, label: "A", amount: "1" },
          { stakeholderId: stakeholderA, label: "A again", amount: "1" },
        ],
      });
      expect(bad.body.result.isError).toBe(true);
      expect(bad.body.result.content[0].text).toMatch(/^invalid_argument:/);
    });
  });

  describe("phase 2c drafts-first writes", () => {
    it("save_round_scenario creates a SCENARIO only, audited as user via client", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:read",
        "fundraise:write",
      ]);
      const ledgerBefore = await db.securityTransaction.count({
        where: { companyId: companyA },
      });
      const { body } = await callTool(token, "save_round_scenario", {
        name: "Seed at 8M",
        roundType: "SEED",
        model: {
          preMoneyValuation: "8000000",
          newMoney: "2000000",
          targetPostPoolPct: "0.1",
        },
      });
      expect(body.result.isError ?? false).toBe(false);
      const { roundId, status } = body.result.structuredContent;
      expect(status).toBe("SCENARIO");

      const round = await db.fundingRound.findUniqueOrThrow({
        where: { id: roundId },
      });
      expect(round).toMatchObject({ companyId: companyA, status: "SCENARIO" });
      expect(
        await db.securityTransaction.count({ where: { companyId: companyA } }),
      ).toBe(ledgerBefore);

      const audit = await db.audit.findFirstOrThrow({
        where: { companyId: companyA, action: "fundingRound.scenario-saved" },
        orderBy: { occurredAt: "desc" },
      });
      expect(audit.summary).toMatch(/via MCP test/);

      const rounds = (await callTool(token, "list_rounds", {})).body.result
        .structuredContent.rounds;
      expect(rounds.map((r: { id: string }) => r.id)).toContain(roundId);

      const del = await callTool(token, "delete_round_scenario", { roundId });
      expect(del.body.result.structuredContent).toEqual({
        deleted: true,
        roundId,
      });
      expect(
        await db.fundingRound.findUnique({ where: { id: roundId } }),
      ).toBeNull();
    });

    it("delete_round_scenario refuses recorded rounds and other tenants' scenarios", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:write",
      ]);
      const closed = await db.fundingRound.create({
        data: {
          companyId: companyA,
          name: "Closed seed",
          status: "CLOSED",
          currency: "USD",
        },
      });
      const closedRes = await callTool(token, "delete_round_scenario", {
        roundId: closed.id,
      });
      expect(closedRes.body.result.isError).toBe(true);
      expect(
        await db.fundingRound.findUnique({ where: { id: closed.id } }),
      ).not.toBeNull();

      const foreign = await db.fundingRound.create({
        data: {
          companyId: companyB,
          name: "B scenario",
          status: "SCENARIO",
          currency: "USD",
        },
      });
      const foreignRes = await callTool(token, "delete_round_scenario", {
        roundId: foreign.id,
      });
      expect(foreignRes.body.result.content[0].text).toMatch(/^not_found:/);
      expect(
        await db.fundingRound.findUnique({ where: { id: foreign.id } }),
      ).not.toBeNull();
    });
  });

  describe("idempotency keys", () => {
    const model = { preMoneyValuation: "8000000", newMoney: "2000000" };

    it("replays the first result for a retried key; rejects a different payload", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:write",
      ]);
      const key = `retry-${Math.random().toString(36).slice(2)}`;
      const before = await db.fundingRound.count({
        where: { companyId: companyA },
      });

      const first = await callTool(token, "save_round_scenario", {
        name: "Idempotent seed",
        model,
        idempotencyKey: key,
      });
      const second = await callTool(token, "save_round_scenario", {
        name: "Idempotent seed",
        model,
        idempotencyKey: key,
      });
      expect(second.body.result.structuredContent.roundId).toBe(
        first.body.result.structuredContent.roundId,
      );
      expect(
        second.body.result.content
          .map((c: { text: string }) => c.text)
          .join(" "),
      ).toMatch(/Replayed/);
      expect(
        await db.fundingRound.count({ where: { companyId: companyA } }),
      ).toBe(before + 1);

      const conflict = await callTool(token, "save_round_scenario", {
        name: "A different scenario",
        model,
        idempotencyKey: key,
      });
      expect(conflict.body.result.isError).toBe(true);
      expect(conflict.body.result.content[0].text).toMatch(/^conflict:/);
    });

    it("concurrent retries with the same key write once", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:write",
      ]);
      const key = `race-${Math.random().toString(36).slice(2)}`;
      const before = await db.fundingRound.count({
        where: { companyId: companyA },
      });
      const args = { name: "Raced scenario", model, idempotencyKey: key };
      const [a, b] = await Promise.all([
        callTool(token, "save_round_scenario", args),
        callTool(token, "save_round_scenario", args),
      ]);
      expect(
        await db.fundingRound.count({ where: { companyId: companyA } }),
      ).toBe(before + 1);
      const results = [a, b].map((r) => r.body.result);
      const ok = results.filter((r) => !r.isError);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      const ids = new Set(ok.map((r) => r.structuredContent.roundId));
      expect(ids.size).toBe(1);
      for (const r of results.filter((r) => r.isError)) {
        expect(r.content[0].text).toMatch(
          /^conflict: A request with this idempotencyKey is still in progress/,
        );
      }
    });

    it("a failed write frees the key; an abandoned reservation is reclaimed", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:write",
      ]);
      const key = `fail-${Math.random().toString(36).slice(2)}`;
      const bad = await callTool(token, "save_round_scenario", {
        name: "Bad",
        model: {
          ...model,
          investors: [
            { stakeholderId: stakeholderA, label: "A", amount: "1" },
            { stakeholderId: stakeholderA, label: "A", amount: "1" },
          ],
        },
        idempotencyKey: key,
      });
      expect(bad.body.result.isError).toBe(true);
      expect(await db.mcpIdempotencyKey.count({ where: { key } })).toBe(0);
      const good = await callTool(token, "save_round_scenario", {
        name: "Good",
        model,
        idempotencyKey: key,
      });
      expect(good.body.result.isError ?? false).toBe(false);

      // A pending reservation left by a crashed request (10 minutes old).
      const stale = `stale-${Math.random().toString(36).slice(2)}`;
      const grant = await db.mcpIdempotencyKey.findFirstOrThrow({
        where: { key },
      });
      await db.mcpIdempotencyKey.create({
        data: {
          grantId: grant.grantId,
          key: stale,
          toolName: "save_round_scenario",
          requestHash: "irrelevant",
          createdAt: new Date(Date.now() - 10 * 60 * 1000),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      const reclaimed = await callTool(token, "save_round_scenario", {
        name: "Reclaimed",
        model,
        idempotencyKey: stale,
      });
      expect(reclaimed.body.result.isError ?? false).toBe(false);
      const row = await db.mcpIdempotencyKey.findFirstOrThrow({
        where: { key: stale },
      });
      expect(row.completedAt).not.toBeNull();
    });

    it("expired keys are cleaned up and can be reused; keys are per grant", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:write",
      ]);
      const key = `expire-${Math.random().toString(36).slice(2)}`;
      const first = await callTool(token, "save_round_scenario", {
        name: "Expiring",
        model,
        idempotencyKey: key,
      });
      await db.mcpIdempotencyKey.updateMany({
        where: { key },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const again = await callTool(token, "save_round_scenario", {
        name: "Expiring",
        model,
        idempotencyKey: key,
      });
      expect(again.body.result.structuredContent.roundId).not.toBe(
        first.body.result.structuredContent.roundId,
      );
      expect(await db.mcpIdempotencyKey.count({ where: { key } })).toBe(1);

      // Same key, different grant (another user): independent.
      const { user } = await createMember(db, companyA);
      const other = await tokenFor(user.id, companyA, ["fundraise:write"]);
      const otherRes = await callTool(other, "save_round_scenario", {
        name: "Different grant",
        model,
        idempotencyKey: key,
      });
      expect(otherRes.body.result.isError ?? false).toBe(false);
      expect(await db.mcpIdempotencyKey.count({ where: { key } })).toBe(2);
    });
  });
  describe("create_stakeholder", () => {
    it("creates one stakeholder, audited as user via client, no ledger change", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:read",
        "stakeholders:write",
      ]);
      const email = `advisor-${Math.random()
        .toString(36)
        .slice(2)}@example.com`;
      const ledgerBefore = await db.securityTransaction.count({
        where: { companyId: companyA },
      });
      const { body } = await callTool(token, "create_stakeholder", {
        name: "Grace Example",
        email,
        currentRelationship: "ADVISOR",
        country: "US",
      });
      expect(body.result.isError ?? false).toBe(false);
      const { stakeholderId, name } = body.result.structuredContent;
      expect(name).toBe("Grace Example");

      const row = await db.stakeholder.findUniqueOrThrow({
        where: { id: stakeholderId },
      });
      expect(row).toMatchObject({
        companyId: companyA,
        email,
        stakeholderType: "INDIVIDUAL",
        currentRelationship: "ADVISOR",
        country: "US",
      });
      expect(
        await db.securityTransaction.count({ where: { companyId: companyA } }),
      ).toBe(ledgerBefore);

      const audit = await db.audit.findFirstOrThrow({
        where: { companyId: companyA, action: "stakeholder.added" },
        orderBy: { occurredAt: "desc" },
      });
      expect(audit.summary).toMatch(/via MCP test/);
      expect(audit.summary).toMatch(/Grace Example/);

      const got = await callTool(token, "get_stakeholder", { stakeholderId });
      expect(got.body.result.isError ?? false).toBe(false);
    });

    it("a duplicate email is a conflict, not a crash", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:write",
      ]);
      const email = `dup-${Math.random().toString(36).slice(2)}@example.com`;
      const first = await callTool(token, "create_stakeholder", {
        name: "First",
        email,
      });
      expect(first.body.result.isError ?? false).toBe(false);
      const second = await callTool(token, "create_stakeholder", {
        name: "Second",
        email,
      });
      expect(second.body.result.isError).toBe(true);
      expect(second.body.result.content[0].text).toMatch(/^conflict:/);
    });

    it("replays a retry with the same idempotency key", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:write",
      ]);
      const key = `stk-${Math.random().toString(36).slice(2)}`;
      const args = {
        name: "Retry Person",
        email: `retry-${Math.random().toString(36).slice(2)}@example.com`,
        idempotencyKey: key,
      };
      const first = await callTool(token, "create_stakeholder", args);
      const second = await callTool(token, "create_stakeholder", args);
      expect(first.body.result.isError ?? false).toBe(false);
      expect(second.body.result.isError ?? false).toBe(false);
      expect(second.body.result.structuredContent.stakeholderId).toBe(
        first.body.result.structuredContent.stakeholderId,
      );
      expect(await db.stakeholder.count({ where: { email: args.email } })).toBe(
        1,
      );
    });

    it("rejects invalid input", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "stakeholders:write",
      ]);
      const bad = await callTool(token, "create_stakeholder", {
        name: "No Email",
        email: "not-an-email",
      });
      expect(bad.body.result.isError).toBe(true);
    });
  });
  describe("draft_issuance", () => {
    const base = () => ({
      stakeholderId: stakeholderA,
      shareClassId: shareClassA,
      certificateId: `CS-${Math.random().toString(36).slice(2, 10)}`,
      quantity: "25000",
      pricePerShare: "0.0001",
      issueDate: "2026-12-01",
      boardApprovalDate: "2026-11-28",
      vestingStartDate: "2026-12-01",
      vestingMonths: 48,
      cliffMonths: 12,
    });

    it("creates a DRAFT share and a DRAFT ledger mirror; nothing posted", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
        "captable:read",
      ]);
      const posted = () =>
        db.securityTransaction.count({
          where: { companyId: companyA, status: "POSTED" },
        });
      const postedBefore = await posted();
      const args = base();
      const { body } = await callTool(token, "draft_issuance", args);
      expect(body.result.isError ?? false).toBe(false);
      const out = body.result.structuredContent;
      expect(out).toMatchObject({
        certificateId: args.certificateId,
        status: "DRAFT",
      });

      const share = await db.share.findUniqueOrThrow({
        where: { id: out.shareId },
      });
      expect(share).toMatchObject({
        companyId: companyA,
        status: "DRAFT",
        quantity: 25000n,
        vestingMonths: 48,
        cliffMonths: 12,
      });
      expect(share.pricePerShare?.toString()).toBe("0.0001");

      const mirror = await db.securityTransaction.findUniqueOrThrow({
        where: { id: out.ledgerTransactionId },
      });
      expect(mirror).toMatchObject({ shareId: share.id, status: "DRAFT" });
      expect(await posted()).toBe(postedBefore);

      const company = await db.company.findUniqueOrThrow({
        where: { id: companyA },
      });
      expect(out.reviewUrl).toMatch(
        new RegExp(`/${company.publicId}/securities/shares$`),
      );

      const audit = await db.audit.findFirstOrThrow({
        where: { companyId: companyA, action: "share.created" },
        orderBy: { occurredAt: "desc" },
      });
      expect(audit.summary).toMatch(/via MCP test/);

      // Drafts are outside the cap table.
      const view = (
        await callTool(token, "get_cap_table", { view: "outstanding" })
      ).body.result.structuredContent;
      const ada = view.rows.find(
        (r: { stakeholderId: string }) => r.stakeholderId === stakeholderA,
      );
      expect(ada.total).toBe("4000000");
    });

    it("never touches another company's stakeholder", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const { body } = await callTool(token, "draft_issuance", {
        ...base(),
        stakeholderId: stakeholderB,
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/^not_found:/);
    });

    it("a duplicate certificate is a conflict", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const args = base();
      const first = await callTool(token, "draft_issuance", args);
      expect(first.body.result.isError ?? false).toBe(false);
      const second = await callTool(token, "draft_issuance", args);
      expect(second.body.result.isError).toBe(true);
      expect(second.body.result.content[0].text).toMatch(/^conflict:/);
    });

    it("validates quantity and vesting", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const zero = await callTool(token, "draft_issuance", {
        ...base(),
        quantity: "0",
      });
      expect(zero.body.result.isError).toBe(true);
      const cliff = await callTool(token, "draft_issuance", {
        ...base(),
        vestingMonths: 12,
        cliffMonths: 24,
      });
      expect(cliff.body.result.isError).toBe(true);
      expect(cliff.body.result.content[0].text).toMatch(/^invalid_argument:/);
    });

    it("replays a retry with the same idempotency key", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const args = {
        ...base(),
        idempotencyKey: `iss-${Math.random().toString(36).slice(2)}`,
      };
      const first = await callTool(token, "draft_issuance", args);
      const second = await callTool(token, "draft_issuance", args);
      expect(second.body.result.isError ?? false).toBe(false);
      expect(second.body.result.structuredContent.shareId).toBe(
        first.body.result.structuredContent.shareId,
      );
    });
  });
  describe("draft_safe and draft_convertible_note", () => {
    const posted = () =>
      db.securityTransaction.count({
        where: { companyId: companyA, status: "POSTED" },
      });

    it("draft_safe creates a DRAFT SAFE with a DRAFT mirror; nothing posted", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const postedBefore = await posted();
      const { body } = await callTool(token, "draft_safe", {
        stakeholderId: stakeholderA,
        capital: "250000",
        valuationCap: "8000000",
        discountPercent: "20",
        proRata: true,
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
      });
      expect(body.result.isError ?? false).toBe(false);
      const out = body.result.structuredContent;
      expect(out.status).toBe("DRAFT");
      expect(out.reviewUrl).toMatch(/\/fundraise\/safes$/);

      const safe = await db.safe.findUniqueOrThrow({
        where: { id: out.safeId },
      });
      expect(safe).toMatchObject({
        companyId: companyA,
        status: "DRAFT",
        type: "POST_MONEY",
        proRata: true,
      });
      expect(safe.capital.toString()).toBe("250000");
      expect(safe.discountRate?.toString()).toBe("0.2");
      const mirrors = await db.securityTransaction.findMany({
        where: { safeId: safe.id },
      });
      expect(mirrors.map((m) => m.status)).toEqual(["DRAFT"]);
      expect(await posted()).toBe(postedBefore);

      const audit = await db.audit.findFirstOrThrow({
        where: { companyId: companyA, action: "safe.created" },
        orderBy: { occurredAt: "desc" },
      });
      expect(audit.summary).toMatch(/via MCP test drafted a SAFE/);
    });

    it("draft_safe never touches another company's stakeholder", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const { body } = await callTool(token, "draft_safe", {
        stakeholderId: stakeholderB,
        capital: "1000",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/^not_found:/);
    });

    it("draft_safe validates rates and replays with an idempotency key", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const bad = await callTool(token, "draft_safe", {
        stakeholderId: stakeholderA,
        capital: "1000",
        discountPercent: "120",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
      });
      expect(bad.body.result.isError).toBe(true);

      const args = {
        stakeholderId: stakeholderA,
        capital: "1000",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
        idempotencyKey: `safe-${Math.random().toString(36).slice(2)}`,
      };
      const first = await callTool(token, "draft_safe", args);
      const second = await callTool(token, "draft_safe", args);
      expect(second.body.result.structuredContent.safeId).toBe(
        first.body.result.structuredContent.safeId,
      );
    });

    it("draft_convertible_note creates a DRAFT note; no ledger entry", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:write",
      ]);
      const postedBefore = await posted();
      const { body } = await callTool(token, "draft_convertible_note", {
        instrumentTemplateCode: noteTemplateA,
        stakeholderId: stakeholderA,
        capital: "100000",
        discountPercent: "20",
        interestPercent: "8",
        interestMethod: "SIMPLE",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
        maturityDate: "2028-12-01",
      });
      expect(body.result.isError ?? false).toBe(false);
      const out = body.result.structuredContent;
      expect(out.status).toBe("DRAFT");
      expect(out.publicId).toMatch(/^CN-/);
      expect(out.reviewUrl).toMatch(/\/fundraise\/convertible-notes$/);

      const note = await db.convertibleNote.findUniqueOrThrow({
        where: { id: out.noteId },
      });
      expect(note).toMatchObject({ companyId: companyA, status: "DRAFT" });
      expect(note.interestRate?.toString()).toBe("0.08");
      expect(note.discountRate?.toString()).toBe("0.2");
      expect(
        await db.securityTransaction.count({
          where: { convertibleNoteId: note.id, status: "POSTED" },
        }),
      ).toBe(0);
      expect(await posted()).toBe(postedBefore);

      const audit = await db.audit.findFirstOrThrow({
        where: { companyId: companyA, action: "convertibleNote.created" },
        orderBy: { occurredAt: "desc" },
      });
      expect(audit.summary).toMatch(/via MCP test/);
    });

    it("draft_convertible_note explains invalid input", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "fundraise:write",
      ]);
      const common = {
        stakeholderId: stakeholderA,
        capital: "1000",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
      };
      const template = await callTool(token, "draft_convertible_note", {
        ...common,
        instrumentTemplateCode: "NOT_A_TEMPLATE",
      });
      expect(template.body.result.content[0].text).toMatch(
        new RegExp(`^invalid_argument:.*Enabled templates: .*${noteTemplateA}`),
      );
      const interest = await callTool(token, "draft_convertible_note", {
        ...common,
        instrumentTemplateCode: noteTemplateA,
        interestPercent: "8",
      });
      expect(interest.body.result.content[0].text).toMatch(
        /^invalid_argument:.*interestMethod/,
      );
      const other = await callTool(token, "draft_convertible_note", {
        ...common,
        instrumentTemplateCode: noteTemplateA,
        stakeholderId: stakeholderB,
      });
      expect(other.body.result.content[0].text).toMatch(/^not_found:/);
    });

    it("draft_convertible_note needs fundraise:write, not securities:write", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "securities:write",
      ]);
      const { status } = await callTool(token, "draft_convertible_note", {
        instrumentTemplateCode: noteTemplateA,
        stakeholderId: stakeholderA,
        capital: "1000",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
      });
      expect(status).toBe(403);
    });
  });
  describe("record_transaction (preview only)", () => {
    let adaLot: string;
    let buyer: string;
    const ledgerState = async () => ({
      entries: await db.securityTransaction.count({
        where: { companyId: companyA },
      }),
      audits: await db.audit.count({ where: { companyId: companyA } }),
    });

    beforeAll(async () => {
      const { loadLedgerContext } = await import(
        "@/server/transactions/ledger-context"
      );
      const { loadHoldings } = await import("@/server/transactions/holdings");
      const holdings = await loadHoldings(
        db,
        await loadLedgerContext(db, companyA),
        new Date("2026-12-01"),
      );
      const lot = holdings.find(
        (h) => h.stakeholderId === stakeholderA && h.kind === "SHARE",
      );
      if (!lot) throw new Error("seed: Ada has no share lot");
      adaLot = lot.securityId;
      buyer = (
        await db.stakeholder.create({
          data: {
            companyId: companyA,
            name: "Secondary Buyer",
            email: `buyer.${Math.random().toString(36).slice(2)}@example.test`,
          },
        })
      ).id;
    });

    it("returns the planned entries and writes nothing", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "transactions:write",
      ]);
      const before = await ledgerState();
      const { body } = await callTool(token, "record_transaction", {
        flow: "transfer",
        shareId: adaLot,
        toStakeholderId: buyer,
        quantity: "1000",
        pricePerShare: "1.25",
        effectiveDate: "2026-12-01",
        approvalDate: "2026-11-28",
      });
      expect(body.result.isError ?? false).toBe(false);
      const out = body.result.structuredContent;
      expect(out).toMatchObject({ preview: true, valid: true, issues: [] });
      expect(out.entries[0]).toMatchObject({
        type: "TRANSFER",
        effectiveDate: "2026-12-01",
        from: { id: stakeholderA, name: "Ada Founder" },
        to: { id: buyer, name: "Secondary Buyer" },
        quantity: "1000",
        pricePerShare: "1.25",
        amount: "1250",
      });
      const company = await db.company.findUniqueOrThrow({
        where: { id: companyA },
      });
      expect(out.reviewUrl).toMatch(
        new RegExp(`/${company.publicId}/securities/transactions$`),
      );
      expect(await ledgerState()).toEqual(before);
    });

    it("reports blocking issues instead of failing", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "transactions:write",
      ]);
      const before = await ledgerState();
      const tooMany = await callTool(token, "record_transaction", {
        flow: "transfer",
        shareId: adaLot,
        toStakeholderId: buyer,
        quantity: "5000000",
        effectiveDate: "2026-12-01",
        approvalDate: "2026-11-28",
      });
      const out = tooMany.body.result.structuredContent;
      expect(out.valid).toBe(false);
      expect(out.entries).toEqual([]);
      expect(out.issues.length).toBeGreaterThan(0);

      // Another company's stakeholder is unknown here.
      const cross = await callTool(token, "record_transaction", {
        flow: "transfer",
        shareId: adaLot,
        toStakeholderId: stakeholderB,
        quantity: "10",
        effectiveDate: "2026-12-01",
        approvalDate: "2026-11-28",
      });
      expect(cross.body.result.structuredContent.valid).toBe(false);
      expect(
        cross.body.result.structuredContent.issues.map(
          (i: { field: string | null }) => i.field,
        ),
      ).toContain("toStakeholderId");
      expect(await ledgerState()).toEqual(before);
    });

    it("validates the flow's required fields", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "transactions:write",
      ]);
      const { body } = await callTool(token, "record_transaction", {
        flow: "repurchase",
        shareId: adaLot,
        quantity: "10",
        effectiveDate: "2026-12-01",
        approvalDate: "2026-11-28",
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(
        /^invalid_argument:.*pricePerShare/,
      );
    });
  });

  describe("resources", () => {
    const read = (token: string, uri: string) =>
      rpc(token, "resources/read", { uri });

    it("lists only the resources the token's scopes allow, for its company", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const templates = (await rpc(token, "resources/templates/list")).body
        .result.resourceTemplates;
      expect(
        templates.map((t: { uriTemplate: string }) => t.uriTemplate).sort(),
      ).toEqual([
        "captable://{companyId}/snapshot/{date}",
        "company://{companyId}/profile",
      ]);
      const listed = (await rpc(token, "resources/list")).body.result.resources;
      const uris = listed.map((r: { uri: string }) => r.uri);
      expect(uris).toContain(`company://${companyA}/profile`);
      expect(
        uris.some((u: string) =>
          u.startsWith(`captable://${companyA}/snapshot/`),
        ),
      ).toBe(true);
      expect(uris.some((u: string) => u.startsWith("ledger://"))).toBe(false);
    });

    it("reads the company profile and a cap table snapshot as JSON", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const profile = await read(token, `company://${companyA}/profile`);
      const [content] = profile.body.result.contents;
      expect(content.mimeType).toBe("application/json");
      const { getCompanySettings } = await import("../tools/company");
      expect(() =>
        getCompanySettings.output.parse(JSON.parse(content.text)),
      ).not.toThrow();

      const snap = await read(
        token,
        `captable://${companyA}/snapshot/2026-12-31`,
      );
      const view = JSON.parse(snap.body.result.contents[0].text);
      expect(view.companyId).toBe(companyA);
      const ada = view.rows.find(
        (r: { stakeholderId: string }) => r.stakeholderId === stakeholderA,
      );
      expect(ada.total).toBe("4000000");
    });

    it("reads the latest ledger entries with transactions:read", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "transactions:read",
      ]);
      const res = await read(token, `ledger://${companyA}`);
      const page = JSON.parse(res.body.result.contents[0].text);
      expect(page.items.map((i: { id: string }) => i.id)).toContain(txA);
    });

    it("never resolves another company's URI", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "captable:read",
        "transactions:read",
      ]);
      for (const uri of [
        `company://${companyB}/profile`,
        `captable://${companyB}/snapshot/2026-12-31`,
        `ledger://${companyB}`,
      ]) {
        const res = await read(token, uri);
        expect(res.body.result).toBeUndefined();
        expect(res.body.error.code).toBe(-32002);
      }
    });

    it("rejects a bad date and resources outside the token's scopes", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const bad = await read(
        token,
        `captable://${companyA}/snapshot/yesterday`,
      );
      expect(bad.body.error.code).toBe(-32602);
      const noScope = await read(token, `ledger://${companyA}`);
      expect(noScope.body.result).toBeUndefined();
      expect(noScope.body.error).toBeDefined();
    });
  });

  describe("prompts", () => {
    const getPrompt = (
      token: string,
      name: string,
      args: Record<string, string>,
    ) => rpc(token, "prompts/get", { name, arguments: args });

    it("lists only the prompts the token's scopes allow", async () => {
      const token = await tokenFor(members.admin, companyA, ["captable:read"]);
      const { body } = await rpc(token, "prompts/list");
      expect(body.result.prompts.map((p: { name: string }) => p.name)).toEqual([
        "board_summary",
      ]);
      const all = await tokenFor(members.admin, companyA, [
        "captable:read",
        "fundraise:read",
        "transactions:read",
      ]);
      const names = (await rpc(all, "prompts/list")).body.result.prompts.map(
        (p: { name: string }) => p.name,
      );
      expect(names.sort()).toEqual([
        "board_summary",
        "model_next_round",
        "quarterly_ledger_review",
      ]);
    });

    it("renders instructions for the token's company, reading nothing", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "captable:read",
        "transactions:read",
      ]);
      const audits = await db.audit.count({ where: { companyId: companyA } });
      const board = await getPrompt(token, "board_summary", {
        asOf: "2026-12-31",
      });
      const text = board.body.result.messages[0].content.text;
      expect(board.body.result.messages[0].role).toBe("user");
      expect(text).toContain('asOf "2026-12-31"');
      expect(text).toContain(`company://${companyA}/profile`);

      const review = await getPrompt(token, "quarterly_ledger_review", {
        quarter: "2026-Q4",
      });
      expect(review.body.result.messages[0].content.text).toContain(
        'from "2026-10-01" and to "2026-12-31"',
      );
      expect(await db.audit.count({ where: { companyId: companyA } })).toBe(
        audits,
      );
    });

    it("validates arguments and scopes", async () => {
      const token = await tokenFor(members.admin, companyA, [
        "transactions:read",
      ]);
      const bad = await getPrompt(token, "quarterly_ledger_review", {
        quarter: "Q4",
      });
      expect(bad.body.error.code).toBe(-32602);
      const noScope = await getPrompt(token, "model_next_round", {
        preMoneyValuation: "8000000",
        newMoney: "2000000",
      });
      expect(noScope.body.error).toBeDefined();
    });
  });
});
