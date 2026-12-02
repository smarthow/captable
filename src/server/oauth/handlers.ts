import type { TPrismaOrTransaction } from "@/server/db";
import type { FetchClientMetadataOptions } from "./cimd";
import {
  authenticateClient,
  readClientCredentials,
  registerClient,
} from "./clients";
import type { OAuthServerConfig } from "./config";
import { OAuthError, oauthErrorResponse, oauthJson } from "./errors";
import {
  authorizationServerMetadata,
  protectedResourceMetadata,
} from "./metadata";
import { RateLimiter, clientIp } from "./rate-limit";
import {
  exchangeAuthorizationCode,
  refreshAccessToken,
  revokeToken,
} from "./tokens";

/**
 * Framework-agnostic handlers for the OAuth endpoints. Next.js route files
 * only bind them to `db` and the runtime config.
 */

export interface OAuthHandlerDeps {
  db: TPrismaOrTransaction;
  config: OAuthServerConfig;
  fetchOptions?: FetchClientMetadataOptions;
}

const MAX_BODY_BYTES = 16 * 1024;
const registerLimiter = new RateLimiter(20, 60 * 60 * 1000);
const tokenLimiter = new RateLimiter(120, 60 * 1000);

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
} as const;

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function withCors(res: Response): Response {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
  return res;
}

async function readBody(req: Request): Promise<string> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES)
    throw new OAuthError("invalid_request", "Request body too large");
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES)
    throw new OAuthError("invalid_request", "Request body too large");
  return text;
}

async function readForm(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded")) {
    throw new OAuthError(
      "invalid_request",
      "Content-Type must be application/x-www-form-urlencoded",
    );
  }
  return new URLSearchParams(await readBody(req));
}

function rateLimited(retryAfter: number): Response {
  return oauthJson(
    {
      error: "temporarily_unavailable",
      error_description: "Too many requests",
    },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

export function handleAuthorizationServerMetadata({
  config,
}: OAuthHandlerDeps): Response {
  return withCors(
    Response.json(authorizationServerMetadata(config), {
      headers: { "Cache-Control": "public, max-age=3600" },
    }),
  );
}

export function handleProtectedResourceMetadata({
  config,
}: OAuthHandlerDeps): Response {
  return withCors(
    Response.json(protectedResourceMetadata(config), {
      headers: { "Cache-Control": "public, max-age=3600" },
    }),
  );
}

export async function handleRegister(
  deps: OAuthHandlerDeps,
  req: Request,
): Promise<Response> {
  try {
    const limit = registerLimiter.hit(clientIp(req.headers));
    if (!limit.ok) return withCors(rateLimited(limit.retryAfter));
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch (e) {
      if (e instanceof OAuthError) throw e;
      throw new OAuthError(
        "invalid_client_metadata",
        "Body must be a JSON object",
      );
    }
    const result = await registerClient(deps.db, body);
    return withCors(oauthJson(result, { status: 201 }));
  } catch (e) {
    return withCors(oauthErrorResponse(e));
  }
}

export async function handleToken(
  deps: OAuthHandlerDeps,
  req: Request,
): Promise<Response> {
  try {
    const form = await readForm(req);
    const creds = readClientCredentials(req.headers, form);
    const limit = tokenLimiter.hit(
      `${clientIp(req.headers)}:${creds.clientId ?? ""}`,
    );
    if (!limit.ok) return withCors(rateLimited(limit.retryAfter));
    const client = await authenticateClient(
      deps.db,
      deps.config,
      creds,
      deps.fetchOptions,
    );
    const grantType = form.get("grant_type");
    if (grantType && !client.grantTypes.includes(grantType)) {
      throw new OAuthError(
        "unauthorized_client",
        `Client may not use ${grantType}`,
      );
    }
    switch (grantType) {
      case "authorization_code":
        return withCors(
          oauthJson(
            await exchangeAuthorizationCode(deps.db, deps.config, client, form),
          ),
        );
      case "refresh_token":
        return withCors(
          oauthJson(
            await refreshAccessToken(deps.db, deps.config, client, form),
          ),
        );
      default:
        throw new OAuthError(
          "unsupported_grant_type",
          "grant_type must be authorization_code or refresh_token",
        );
    }
  } catch (e) {
    return withCors(oauthErrorResponse(e));
  }
}

export async function handleRevoke(
  deps: OAuthHandlerDeps,
  req: Request,
): Promise<Response> {
  try {
    const form = await readForm(req);
    const token = form.get("token");
    if (!token) throw new OAuthError("invalid_request", "token is required");
    const client = await authenticateClient(
      deps.db,
      deps.config,
      readClientCredentials(req.headers, form),
      deps.fetchOptions,
    );
    await revokeToken(deps.db, client, token);
    return withCors(
      new Response(null, {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }),
    );
  } catch (e) {
    return withCors(oauthErrorResponse(e));
  }
}
