import { OAUTH_SCOPE_NAMES, formatScopeParam } from "@/lib/oauth/scopes";
import type { TPrismaOrTransaction } from "@/server/db";
import type { OAuthServerConfig } from "@/server/oauth/config";
import { protectedResourceMetadataUrl } from "@/server/oauth/metadata";
import { RateLimiter } from "@/server/oauth/rate-limit";
import {
  type AccessTokenFailure,
  verifyAccessToken,
} from "@/server/oauth/tokens";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createAuthorizer } from "./authorize-adapter";
import { createMcpServer } from "./server";
import { findTool } from "./tools";

export interface McpHttpDeps {
  db: TPrismaOrTransaction;
  config: OAuthServerConfig;
  rateLimiter?: RateLimiter;
}

const MAX_BODY_BYTES = 1024 * 1024;
/** Per-token budget. Generous for interactive agents, caps runaway loops. */
const defaultLimiter = new RateLimiter(120, 60 * 1000);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers":
    "WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version",
};

const FAILURE_DESCRIPTIONS: Record<
  Exclude<AccessTokenFailure, "missing">,
  string
> = {
  invalid: "The access token is invalid",
  expired: "The access token expired",
  revoked: "The access token was revoked",
  wrong_audience: "The access token was not issued for this resource",
  no_membership: "The user is no longer an active member of the company",
};

function quote(v: string) {
  return `"${v.replace(/["\\]/g, "")}"`;
}

function jsonRpcError(
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
) {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }),
    {
      status,
      headers: { "Content-Type": "application/json", ...CORS, ...headers },
    },
  );
}

/** 401 per RFC 6750 §3 + RFC 9728 §5.1, pointing clients at the PRM document. */
export function unauthorized(
  config: OAuthServerConfig,
  failure: AccessTokenFailure,
): Response {
  const parts = [
    `resource_metadata=${quote(protectedResourceMetadataUrl(config))}`,
  ];
  parts.push(`scope=${quote(formatScopeParam(OAUTH_SCOPE_NAMES))}`);
  if (failure !== "missing") {
    parts.push(
      `error="invalid_token"`,
      `error_description=${quote(FAILURE_DESCRIPTIONS[failure])}`,
    );
  }
  return jsonRpcError(
    401,
    -32001,
    failure === "missing"
      ? "Authentication required"
      : FAILURE_DESCRIPTIONS[failure],
    {
      "WWW-Authenticate": `Bearer ${parts.join(", ")}`,
    },
  );
}

/** 403 insufficient_scope (MCP step-up authorization): tells the client which scopes to request. */
function insufficientScope(
  config: OAuthServerConfig,
  scopes: string[],
): Response {
  return jsonRpcError(
    403,
    -32001,
    `Insufficient scope: requires ${scopes.join(" ")}`,
    {
      "WWW-Authenticate": `Bearer error="insufficient_scope", scope=${quote(
        formatScopeParam(scopes),
      )}, resource_metadata=${quote(protectedResourceMetadataUrl(config))}`,
    },
  );
}

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  if (!h) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
  return m?.[1] ?? null;
}

function toolCallsIn(body: unknown): string[] {
  const msgs = Array.isArray(body) ? body : [body];
  return msgs.flatMap((m) => {
    if (
      m &&
      typeof m === "object" &&
      (m as { method?: unknown }).method === "tools/call"
    ) {
      const name = (m as { params?: { name?: unknown } }).params?.name;
      return typeof name === "string" ? [name] : [];
    }
    return [];
  });
}

export async function handleMcpRequest(
  deps: McpHttpDeps,
  req: Request,
): Promise<Response> {
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: CORS });

  const verified = await verifyAccessToken(
    deps.db,
    bearer(req),
    deps.config.mcpResource,
  );
  if (!verified.ok) return unauthorized(deps.config, verified.reason);
  const auth = verified.token;

  const limit = (deps.rateLimiter ?? defaultLimiter).hit(auth.tokenId);
  if (!limit.ok) {
    return jsonRpcError(429, -32000, "Rate limit exceeded", {
      "Retry-After": String(limit.retryAfter),
    });
  }

  // Stateless server: no standalone SSE stream and no sessions to delete.
  if (req.method !== "POST") {
    return jsonRpcError(405, -32000, "Method not allowed", {
      Allow: "POST, OPTIONS",
    });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES)
    return jsonRpcError(413, -32600, "Request too large");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonRpcError(400, -32700, "Parse error");
  }

  const missing = new Set<string>();
  for (const name of toolCallsIn(body)) {
    const tool = findTool(name);
    if (tool && !auth.scopes.includes(tool.scope)) missing.add(tool.scope);
  }
  if (missing.size) {
    return insufficientScope(
      deps.config,
      Array.from(new Set([...auth.scopes, ...missing])),
    );
  }

  const can = createAuthorizer(deps.db, auth);
  const server = createMcpServer({
    db: deps.db,
    auth,
    can,
    appUrl: deps.config.issuer,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);

  const forwarded = new Request(req.url, {
    method: "POST",
    headers: req.headers,
    body: raw,
  });
  const res = await transport.handleRequest(forwarded, {
    parsedBody: body,
    authInfo: {
      token: "[redacted]",
      clientId: auth.clientId,
      scopes: auth.scopes,
      expiresAt: Math.floor(auth.expiresAt.getTime() / 1000),
      resource: new URL(deps.config.mcpResource),
      extra: {
        userId: auth.userId,
        companyId: auth.companyId,
        grantId: auth.grantId,
      },
    },
  });
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
  await server.close();
  return res;
}
