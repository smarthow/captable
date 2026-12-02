import type { TPrisma } from "@/server/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  approveAuthorization,
  validateAuthorizationRequest,
} from "../authorize";
import { resolveClient } from "../clients";
import { hashSecret } from "../crypto";
import { handleRegister, handleRevoke, handleToken } from "../handlers";
import { revokeGrant, verifyAccessToken } from "../tokens";
import {
  TEST_DATABASE_URL,
  createCompany,
  createMember,
  createTestDb,
  formRequest,
  jsonRequest,
  pkcePair,
  testConfig,
  testDeps,
} from "./fixtures";

const REDIRECT = "https://client.example/callback";
const RESOURCE = testConfig.mcpResource;

describe.skipIf(!TEST_DATABASE_URL)("OAuth 2.1 flow (integration)", () => {
  let db: TPrisma;
  let deps: ReturnType<typeof testDeps>;
  let companyId: string;
  let userId: string;
  let clientId: string;

  beforeAll(async () => {
    db = await createTestDb();
    deps = testDeps(db);
    const company = await createCompany(db);
    companyId = company.id;
    ({
      user: { id: userId },
    } = await createMember(db, companyId));
    const res = await handleRegister(
      deps,
      jsonRequest("/api/oauth/register", {
        client_name: "Test client",
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      }),
    );
    expect(res.status).toBe(201);
    clientId = ((await res.json()) as { client_id: string }).client_id;
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  async function authorize(
    opts: {
      scopes?: string;
      resource?: string;
      uid?: string;
      cid?: string;
    } = {},
  ) {
    const { verifier, challenge } = pkcePair();
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "xyz",
      scope: opts.scopes ?? "stakeholders:read captable:read",
      resource: opts.resource ?? RESOURCE,
    });
    const v = await validateAuthorizationRequest(db, testConfig, params);
    if (!v.ok) throw new Error(`authorize failed: ${v.error}`);
    const { redirectUrl, grantId } = await approveAuthorization(
      db,
      testConfig,
      {
        request: v.request,
        userId: opts.uid ?? userId,
        companyId: opts.cid ?? companyId,
        approvedScopes: v.request.scopes,
      },
    );
    const url = new URL(redirectUrl);
    expect(url.searchParams.get("state")).toBe("xyz");
    expect(url.searchParams.get("iss")).toBe(testConfig.issuer);
    return { code: url.searchParams.get("code") as string, verifier, grantId };
  }

  async function exchange(
    code: string,
    verifier: string,
    extra: Record<string, string> = {},
  ) {
    const res = await handleToken(
      deps,
      formRequest("/api/oauth/token", {
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        client_id: clientId,
        resource: RESOURCE,
        ...extra,
      }),
    );
    return {
      status: res.status,
      body: (await res.json()) as Record<string, string>,
    };
  }

  async function refresh(
    refreshToken: string,
    extra: Record<string, string> = {},
  ) {
    const res = await handleToken(
      deps,
      formRequest("/api/oauth/token", {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        ...extra,
      }),
    );
    return {
      status: res.status,
      body: (await res.json()) as Record<string, string>,
    };
  }

  it("completes authorization code + PKCE and yields an audience-bound token", async () => {
    const { code, verifier } = await authorize();
    const { status, body } = await exchange(code, verifier);
    expect(status).toBe(200);
    expect(body.token_type).toBe("Bearer");
    expect(body.scope).toBe("captable:read stakeholders:read");
    expect(body.refresh_token).toMatch(/^cto_rt_/);

    const v = await verifyAccessToken(db, body.access_token, RESOURCE);
    expect(v.ok && v.token.companyId).toBe(companyId);
    expect(v.ok && v.token.scopes).toEqual([
      "captable:read",
      "stakeholders:read",
    ]);
  });

  it("rejects a wrong PKCE verifier", async () => {
    const { code } = await authorize();
    const { status, body } = await exchange(code, pkcePair().verifier);
    expect(status).toBe(400);
    expect(body.error).toBe("invalid_grant");
  });

  it("rejects a missing PKCE challenge at the authorization endpoint", async () => {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT,
    });
    const v = await validateAuthorizationRequest(db, testConfig, params);
    expect(v.ok).toBe(false);
    expect(!v.ok && v.error).toBe("invalid_request");
  });

  it("never redirects to an unregistered redirect_uri", async () => {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: "https://evil.example/cb",
      code_challenge: pkcePair().challenge,
      code_challenge_method: "S256",
    });
    const v = await validateAuthorizationRequest(db, testConfig, params);
    expect(v).toMatchObject({ ok: false, redirect: false });
  });

  it("rejects a foreign resource indicator (RFC 8707)", async () => {
    await expect(
      authorize({ resource: "https://other.example/mcp" }),
    ).rejects.toThrow(/invalid_target/);
    const { code, verifier } = await authorize();
    const { body } = await exchange(code, verifier, {
      resource: "https://other.example/mcp",
    });
    expect(body.error).toBe("invalid_target");
  });

  it("rejects tokens presented to another audience", async () => {
    const { code, verifier } = await authorize();
    const { body } = await exchange(code, verifier);
    const v = await verifyAccessToken(
      db,
      body.access_token,
      "https://other.example/api/mcp",
    );
    expect(v).toEqual({ ok: false, reason: "wrong_audience" });
  });

  it("detects authorization code replay and revokes what it issued", async () => {
    const { code, verifier } = await authorize();
    const first = await exchange(code, verifier);
    expect(first.status).toBe(200);
    const second = await exchange(code, verifier);
    expect(second.body.error).toBe("invalid_grant");
    expect(
      await verifyAccessToken(db, first.body.access_token, RESOURCE),
    ).toEqual({ ok: false, reason: "revoked" });
  });

  it("rotates refresh tokens and revokes the family on reuse", async () => {
    const { code, verifier } = await authorize();
    const t1 = (await exchange(code, verifier)).body;
    const t2 = await refresh(t1.refresh_token as string);
    expect(t2.status).toBe(200);
    expect(t2.body.refresh_token).not.toBe(t1.refresh_token);

    const reuse = await refresh(t1.refresh_token as string);
    expect(reuse.body.error).toBe("invalid_grant");
    expect(reuse.body.error_description).toMatch(/reuse/);
    // The legitimately rotated token is dead too.
    expect((await refresh(t2.body.refresh_token as string)).body.error).toBe(
      "invalid_grant",
    );
    expect(
      (await verifyAccessToken(db, t2.body.access_token, RESOURCE)).ok,
    ).toBe(false);
  });

  it("allows narrowing but not widening scopes on refresh", async () => {
    const { code, verifier } = await authorize();
    const t1 = (await exchange(code, verifier)).body;
    const wide = await refresh(t1.refresh_token as string, {
      scope: "securities:write",
    });
    expect(wide.body.error).toBe("invalid_scope");
    // The rejected request did not burn the refresh token.
    const narrow = await refresh(t1.refresh_token as string, {
      scope: "captable:read",
    });
    expect(narrow.body.scope).toBe("captable:read");
  });

  it("rejects expired access tokens", async () => {
    const { code, verifier } = await authorize();
    const { body } = await exchange(code, verifier);
    await db.oAuthAccessToken.updateMany({
      where: { tokenHash: hashSecret(body.access_token as string) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await verifyAccessToken(db, body.access_token, RESOURCE)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("rejects expired authorization codes", async () => {
    const { code, verifier, grantId } = await authorize();
    await db.oAuthAuthorizationCode.updateMany({
      where: { grantId },
      data: { expiresAt: new Date(0) },
    });
    expect((await exchange(code, verifier)).body.error).toBe("invalid_grant");
  });

  it("stops working as soon as the member is removed", async () => {
    const company = await createCompany(db);
    const { user, member } = await createMember(db, company.id);
    const { code, verifier } = await authorize({
      uid: user.id,
      cid: company.id,
    });
    const t = (await exchange(code, verifier)).body;
    expect((await verifyAccessToken(db, t.access_token, RESOURCE)).ok).toBe(
      true,
    );

    await db.member.update({
      where: { id: member.id },
      data: { status: "INACTIVE" },
    });
    expect(await verifyAccessToken(db, t.access_token, RESOURCE)).toEqual({
      ok: false,
      reason: "no_membership",
    });
    expect((await refresh(t.refresh_token as string)).body.error).toBe(
      "invalid_grant",
    );
  });

  it("refuses consent for a company the user is not a member of", async () => {
    const other = await createCompany(db);
    await expect(authorize({ cid: other.id })).rejects.toThrow(
      /not an active member/,
    );
  });

  it("revokes via RFC 7009 and via grant revocation", async () => {
    const a = await authorize();
    const ta = (await exchange(a.code, a.verifier)).body;
    const res = await handleRevoke(
      deps,
      formRequest("/api/oauth/revoke", {
        token: ta.refresh_token as string,
        client_id: clientId,
      }),
    );
    expect(res.status).toBe(200);
    expect((await verifyAccessToken(db, ta.access_token, RESOURCE)).ok).toBe(
      false,
    );

    // Unknown tokens still return 200 (RFC 7009 §2.2).
    const unknown = await handleRevoke(
      deps,
      formRequest("/api/oauth/revoke", { token: "nope", client_id: clientId }),
    );
    expect(unknown.status).toBe(200);

    const b = await authorize();
    const tb = (await exchange(b.code, b.verifier)).body;
    await revokeGrant(db, b.grantId);
    expect(await verifyAccessToken(db, tb.access_token, RESOURCE)).toEqual({
      ok: false,
      reason: "revoked",
    });
  });

  it("re-consent narrowing applies to tokens already issued", async () => {
    const a = await authorize({ scopes: "captable:read stakeholders:read" });
    const ta = (await exchange(a.code, a.verifier)).body;
    await authorize({ scopes: "captable:read" }); // same user/company/client: grant updated
    const v = await verifyAccessToken(db, ta.access_token, RESOURCE);
    expect(v.ok && v.token.scopes).toEqual(["captable:read"]);
  });

  it("authenticates confidential clients and rejects bad secrets", async () => {
    const reg = await handleRegister(
      deps,
      jsonRequest("/api/oauth/register", {
        redirect_uris: [REDIRECT],
        grant_types: ["authorization_code", "refresh_token"],
      }),
    );
    const body = (await reg.json()) as Record<string, string>;
    expect(body.token_endpoint_auth_method).toBe("client_secret_basic");
    expect(body.client_secret).toMatch(/^cto_cs_/);
    const basic = (secret: string) => ({
      authorization: `Basic ${Buffer.from(
        `${body.client_id}:${secret}`,
      ).toString("base64")}`,
    });
    const bad = await handleToken(
      deps,
      formRequest(
        "/api/oauth/token",
        { grant_type: "refresh_token", refresh_token: "x" },
        basic("wrong"),
      ),
    );
    expect(bad.status).toBe(401);
    const ok = await handleToken(
      deps,
      formRequest(
        "/api/oauth/token",
        { grant_type: "refresh_token", refresh_token: "x" },
        basic(body.client_secret as string),
      ),
    );
    expect(((await ok.json()) as { error: string }).error).toBe(
      "invalid_grant",
    );
  });

  it("refuses refresh_token for clients that did not register it (RFC 7591 default)", async () => {
    const reg = await handleRegister(
      deps,
      jsonRequest("/api/oauth/register", {
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: "none",
      }),
    );
    const { client_id } = (await reg.json()) as { client_id: string };
    const res = await handleToken(
      deps,
      formRequest("/api/oauth/token", {
        grant_type: "refresh_token",
        refresh_token: "cto_rt_x",
        client_id,
      }),
    );
    expect(((await res.json()) as { error: string }).error).toBe(
      "unauthorized_client",
    );
  });

  it("serves a stale metadata document (bounded) when its host is down", async () => {
    const down = {
      resolveHost: async () => ["93.184.216.34"],
      httpGet: () => Promise.reject(new Error("ECONNREFUSED")),
    };
    const mk = (id: string, ageMs: number) =>
      db.oAuthClient.create({
        data: {
          clientId: id,
          registrationType: "METADATA_DOCUMENT",
          clientName: "Stale",
          redirectUris: [REDIRECT],
          grantTypes: ["authorization_code", "refresh_token"],
          metadata: {},
          metadataFetchedAt: new Date(Date.now() - ageMs),
        },
      });
    const recent = `https://stale.example/${Math.random()}/client.json`;
    await mk(recent, 2 * 60 * 60 * 1000); // past the 1 h cache, within 7 d
    const ok = await resolveClient(db, testConfig, recent, down);
    expect(ok?.clientId).toBe(recent);

    const ancient = `https://stale.example/${Math.random()}/client.json`;
    await mk(ancient, 8 * 24 * 60 * 60 * 1000);
    await expect(resolveClient(db, testConfig, ancient, down)).rejects.toThrow(
      /could not be fetched/,
    );
  });

  it("validates dynamic registration metadata", async () => {
    const res = await handleRegister(
      deps,
      jsonRequest("/api/oauth/register", {
        redirect_uris: ["http://evil.example/cb"],
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "invalid_redirect_uri",
    );
  });
});
