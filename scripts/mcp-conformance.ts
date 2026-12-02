/**
 * MCP + OAuth conformance check against a running server.
 *
 *   pnpm mcp:conformance                       # http://localhost:3000
 *   MCP_BASE_URL=https://staging.example pnpm mcp:conformance
 *
 * Token for the authenticated part:
 *   - MCP_CONFORMANCE_TOKEN=<access token>    use an existing token, or
 *   - MCP_CONFORMANCE_SIMULATE_CONSENT=1 (CI only, with DATABASE_URL): create
 *     a FICTIONAL company/user/membership, simulate its consent in the
 *     database, run the real PKCE code exchange over HTTP, and revoke the
 *     grant at the end. Never touches existing users. Do not set it against
 *     a database with real data.
 *
 * Exits non-zero on the first failed check.
 */
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = (process.env.MCP_BASE_URL ?? "http://localhost:3000").replace(
  /\/$/,
  "",
);
const MCP = `${BASE}/api/mcp`;
const REDIRECT = "http://127.0.0.1:53682/callback";

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? "✔" : "✘"} ${name}`);
  if (!ok) {
    failures++;
    if (detail !== undefined)
      console.log(
        "   ",
        typeof detail === "string" ? detail : JSON.stringify(detail),
      );
  }
  return ok;
}

async function json(res: Response) {
  const t = await res.text();
  try {
    return JSON.parse(t) as Record<string, unknown>;
  } catch {
    return { _raw: t };
  }
}

async function discovery() {
  const res = await fetch(MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check("unauthenticated MCP request → 401", res.status === 401, res.status);
  const www = res.headers.get("www-authenticate") ?? "";
  const m = /resource_metadata="([^"]+)"/.exec(www);
  check("WWW-Authenticate carries resource_metadata (RFC 9728 §5.1)", !!m, www);

  const prmUrl =
    m?.[1] ?? `${BASE}/.well-known/oauth-protected-resource/api/mcp`;
  const prm = await json(await fetch(prmUrl));
  check("PRM.resource is the MCP endpoint", prm.resource === MCP, prm.resource);
  const as = (prm.authorization_servers as string[] | undefined)?.[0];
  check("PRM lists an authorization server", !!as, prm);

  const meta = await json(
    await fetch(`${as}/.well-known/oauth-authorization-server`),
  );
  check(
    "AS metadata issuer matches (RFC 8414 §3.3)",
    meta.issuer === as,
    meta.issuer,
  );
  check(
    "PKCE S256 only",
    JSON.stringify(meta.code_challenge_methods_supported) === '["S256"]',
    meta.code_challenge_methods_supported,
  );
  check(
    "no implicit / password grants",
    !(meta.grant_types_supported as string[]).some(
      (g) => g === "implicit" || g === "password",
    ),
  );
  check(
    "Client ID Metadata Documents supported",
    meta.client_id_metadata_document_supported === true,
  );
  check(
    "dynamic registration endpoint advertised",
    typeof meta.registration_endpoint === "string",
  );
  check(
    "revocation endpoint advertised",
    typeof meta.revocation_endpoint === "string",
  );
  return meta as Record<string, string>;
}

async function register(meta: Record<string, string>) {
  const res = await fetch(meta.registration_endpoint as string, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "MCP conformance",
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    }),
  });
  const body = await json(res);
  check(
    "DCR → 201 with client_id (RFC 7591)",
    res.status === 201 && typeof body.client_id === "string",
    body,
  );

  const bad = await fetch(meta.registration_endpoint as string, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }),
  });
  check(
    "DCR rejects non-loopback http redirect_uri",
    bad.status === 400,
    await json(bad),
  );
  return body.client_id as string;
}

async function tokenEndpointNegative(
  meta: Record<string, string>,
  clientId: string,
) {
  const res = await fetch(meta.token_endpoint as string, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: "bogus",
      code_verifier: "x".repeat(43),
      redirect_uri: REDIRECT,
      client_id: clientId,
    }),
  });
  const body = await json(res);
  check(
    "bogus code → 400 invalid_grant",
    res.status === 400 && body.error === "invalid_grant",
    body,
  );
  check(
    "token responses are Cache-Control: no-store",
    res.headers.get("cache-control") === "no-store",
  );

  const pw = await fetch(meta.token_endpoint as string, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "password",
      username: "a",
      password: "b",
      client_id: clientId,
    }),
  });
  check(
    "password grant refused",
    pw.status === 400 || pw.status === 401,
    await json(pw),
  );
}

type Minted = { token: string; cleanup: () => Promise<void> };

async function mintToken(
  meta: Record<string, string>,
  clientId: string,
): Promise<Minted | null> {
  if (process.env.MCP_CONFORMANCE_TOKEN) {
    return {
      token: process.env.MCP_CONFORMANCE_TOKEN,
      cleanup: async () => {},
    };
  }
  if (process.env.MCP_CONFORMANCE_SIMULATE_CONSENT !== "1") {
    console.log(
      "… skipping authenticated checks (set MCP_CONFORMANCE_TOKEN, or MCP_CONFORMANCE_SIMULATE_CONSENT=1 in CI)",
    );
    return null;
  }
  if (!process.env.DATABASE_URL) {
    check("MCP_CONFORMANCE_SIMULATE_CONSENT requires DATABASE_URL", false);
    return null;
  }
  const { PrismaClient } = await import("@prisma/client");
  const { pagination } = await import("prisma-extension-pagination");
  const { createOAuthConfig } = await import("../src/server/oauth/config");
  const { approveAuthorization, validateAuthorizationRequest } = await import(
    "../src/server/oauth/authorize"
  );
  const { revokeGrant } = await import("../src/server/oauth/tokens");
  const { OAUTH_SCOPE_NAMES } = await import("../src/lib/oauth/scopes");
  const db = new PrismaClient().$extends(pagination());
  let grantId: string | undefined;
  let handedOff = false;
  try {
    // Always a dedicated FICTIONAL company/user: never grant tokens on behalf
    // of an existing (possibly real) member.
    const suffix = randomBytes(4).toString("hex");
    const company = await db.company.create({
      data: {
        name: `Conformance Test Co ${suffix}`,
        publicId: `conformance-${suffix}`,
        incorporationType: "c-corp",
        incorporationDate: new Date("2024-01-01"),
        incorporationCountry: "US",
        incorporationState: "DE",
        streetAddress: "1 Example Street",
        city: "Exampleville",
        state: "DE",
        zipcode: "00000",
        country: "US",
      },
    });
    const user = await db.user.create({
      data: {
        email: `conformance-${suffix}@example.test`,
        name: "Conformance Admin",
        emailVerified: new Date(),
      },
    });
    const member = await db.member.create({
      data: {
        userId: user.id,
        companyId: company.id,
        status: "ACTIVE",
        isOnboarded: true,
        role: "ADMIN",
      },
    });
    await db.stakeholder.create({
      data: {
        companyId: company.id,
        name: "Ada Example",
        email: `ada-${suffix}@example.test`,
      },
    });
    const { userId, companyId } = member;
    const config = createOAuthConfig(BASE);
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const v = await validateAuthorizationRequest(
      db as never,
      config,
      new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: OAUTH_SCOPE_NAMES.join(" "),
        resource: MCP,
        state: "s",
      }),
    );
    if (!check("authorization request validates", v.ok, v)) return null;
    if (!v.ok) return null;
    // Simulates the user clicking "Allow access" on the consent screen.
    const approved = await approveAuthorization(db as never, config, {
      request: v.request,
      userId: userId,
      companyId: companyId,
      approvedScopes: [...OAUTH_SCOPE_NAMES],
    });
    grantId = approved.grantId;
    const code = new URL(approved.redirectUrl).searchParams.get(
      "code",
    ) as string;

    const wrong = await fetch(meta.token_endpoint as string, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: randomBytes(32).toString("base64url"),
        redirect_uri: REDIRECT,
        client_id: clientId,
      }),
    });
    check(
      "wrong PKCE verifier → invalid_grant",
      (await json(wrong)).error === "invalid_grant",
    );

    // The failed attempt consumed the code (single use): get a fresh one.
    const again = await approveAuthorization(db as never, config, {
      request: v.request,
      userId: userId,
      companyId: companyId,
      approvedScopes: [...OAUTH_SCOPE_NAMES],
    });
    const res = await fetch(meta.token_endpoint as string, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: new URL(again.redirectUrl).searchParams.get("code") as string,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        client_id: clientId,
        resource: MCP,
      }),
    });
    const tokens = await json(res);
    check(
      "code + PKCE → access and refresh token",
      typeof tokens.access_token === "string" &&
        typeof tokens.refresh_token === "string",
      tokens,
    );

    const r1 = await json(
      await fetch(meta.token_endpoint as string, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token as string,
          client_id: clientId,
        }),
      }),
    );
    check(
      "refresh rotates the refresh token",
      typeof r1.refresh_token === "string" &&
        r1.refresh_token !== tokens.refresh_token,
      r1,
    );
    const token = r1.access_token as string | undefined;
    if (!token) return null;
    handedOff = true;
    return {
      token,
      cleanup: async () => {
        try {
          if (grantId) await revokeGrant(db as never, grantId);
        } finally {
          await db.$disconnect();
        }
        const res = await fetch(MCP, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        });
        check(
          "revoked grant: its token is rejected (401)",
          res.status === 401,
          res.status,
        );
      },
    };
  } finally {
    // Early exit or error: never leave a grant behind.
    if (!handedOff) {
      if (grantId) await revokeGrant(db as never, grantId).catch(() => {});
      await db.$disconnect();
    }
  }
}

async function mcpChecks(token: string) {
  const client = new Client({ name: "mcp-conformance", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(MCP), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  const info = client.getServerVersion();
  check("initialize returns server info", !!info?.name, info);

  const { tools } = await client.listTools();
  check("tools/list returns tools", tools.length > 0, tools.length);
  for (const tool of tools) {
    check(
      `${tool.name}: has outputSchema`,
      tool.outputSchema?.type === "object",
    );
    check(
      `${tool.name}: has readOnly/destructive annotations`,
      typeof tool.annotations?.readOnlyHint === "boolean" &&
        typeof tool.annotations?.destructiveHint === "boolean",
    );
  }

  for (const tool of tools.filter((t) => t.annotations?.readOnlyHint)) {
    const required = (tool.inputSchema.required ?? []) as string[];
    if (required.some((r) => r !== "type")) continue; // needs ids from other calls
    const args = required.includes("type") ? { type: "share" } : {};
    try {
      // The SDK client validates structuredContent against outputSchema.
      const res = await client.callTool({ name: tool.name, arguments: args });
      check(
        `${tool.name}: call succeeds and matches outputSchema`,
        !res.isError && !!res.structuredContent,
        res.content,
      );
    } catch (e) {
      check(
        `${tool.name}: call succeeds and matches outputSchema`,
        false,
        String(e),
      );
    }
  }
  await client.close();
}

async function main() {
  console.log(`MCP conformance against ${BASE}\n`);
  const meta = await discovery();
  const clientId = await register(meta);
  await tokenEndpointNegative(meta, clientId);
  const minted = await mintToken(meta, clientId);
  if (minted) {
    try {
      await mcpChecks(minted.token);
    } finally {
      await minted.cleanup();
    }
  }
  console.log(
    `\n${failures === 0 ? "All checks passed" : `${failures} check(s) failed`}`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
