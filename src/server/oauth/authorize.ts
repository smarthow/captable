import {
  OAUTH_SCOPE_NAMES,
  normalizeScopes,
  parseScopeParam,
} from "@/lib/oauth/scopes";
import type { TPrismaOrTransaction } from "@/server/db";
import type { OAuthClient } from "@prisma/client";
import type { FetchClientMetadataOptions } from "./cimd";
import { resolveClient } from "./clients";
import { type OAuthServerConfig, canonicalResource } from "./config";
import { generateSecret, hashSecret, isValidS256Challenge } from "./crypto";
import { OAuthError, type OAuthErrorCode } from "./errors";
import { findActiveMembership } from "./membership";
import { redirectUriMatches } from "./redirect-uri";

export interface ValidAuthorizationRequest {
  client: OAuthClient;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  /** Requested scopes, normalized. The user may narrow them at consent. */
  scopes: string[];
  resource: string;
}

export type AuthorizationRequestResult =
  | { ok: true; request: ValidAuthorizationRequest }
  /** The client or redirect_uri cannot be trusted: show an error page, never redirect. */
  | { ok: false; redirect: false; error: OAuthErrorCode; description: string }
  /** Report the error back to the client's redirect_uri. */
  | { ok: false; redirect: true; url: string; error: OAuthErrorCode };

export function buildRedirect(
  config: OAuthServerConfig,
  redirectUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v != null) url.searchParams.set(k, v);
  }
  // RFC 9207: identify the issuer in every authorization response.
  url.searchParams.set("iss", config.issuer);
  return url.toString();
}

/**
 * Validates an authorization request (OAuth 2.1 §4.1.1). Client and redirect
 * URI are validated first; only once both are trusted are errors redirected.
 */
export async function validateAuthorizationRequest(
  db: TPrismaOrTransaction,
  config: OAuthServerConfig,
  params: URLSearchParams,
  options: FetchClientMetadataOptions = {},
): Promise<AuthorizationRequestResult> {
  const fatal = (error: OAuthErrorCode, description: string) =>
    ({ ok: false, redirect: false, error, description }) as const;

  for (const key of [
    "client_id",
    "redirect_uri",
    "response_type",
    "state",
    "code_challenge",
    "code_challenge_method",
    "scope",
    "resource",
  ]) {
    if (params.getAll(key).length > 1) {
      return fatal("invalid_request", `Parameter ${key} was repeated`);
    }
  }

  const clientId = params.get("client_id");
  if (!clientId) return fatal("invalid_request", "client_id is required");

  let client: OAuthClient | null;
  try {
    client = await resolveClient(db, config, clientId, options);
  } catch (e) {
    return fatal(
      "invalid_client",
      e instanceof Error ? e.message : "Unknown client",
    );
  }
  if (!client) return fatal("invalid_client", "Unknown client_id");

  const redirectUri = params.get("redirect_uri");
  if (!redirectUri) {
    return fatal("invalid_request", "redirect_uri is required");
  }
  if (!redirectUriMatches(client.redirectUris, redirectUri)) {
    return fatal(
      "invalid_request",
      "redirect_uri is not registered for this client",
    );
  }

  const state = params.get("state");
  const fail = (error: OAuthErrorCode, description: string) =>
    ({
      ok: false,
      redirect: true,
      error,
      url: buildRedirect(config, redirectUri, {
        error,
        error_description: description,
        state,
      }),
    }) as const;

  if (params.get("response_type") !== "code") {
    return fail("unsupported_response_type", "response_type must be code");
  }
  const challenge = params.get("code_challenge");
  if (!challenge) {
    return fail("invalid_request", "PKCE code_challenge is required");
  }
  if (params.get("code_challenge_method") !== "S256") {
    return fail("invalid_request", "code_challenge_method must be S256");
  }
  if (!isValidS256Challenge(challenge)) {
    return fail("invalid_request", "code_challenge is malformed");
  }

  // RFC 8707: this server only issues tokens for its own MCP resource.
  const rawResource = params.get("resource");
  const resource = rawResource
    ? canonicalResource(rawResource)
    : config.mcpResource;
  if (resource !== config.mcpResource) {
    return fail("invalid_target", `resource must be ${config.mcpResource}`);
  }

  const requested = parseScopeParam(params.get("scope"));
  const scopes = requested.length
    ? normalizeScopes(requested)
    : [...OAUTH_SCOPE_NAMES];
  if (scopes.length === 0) {
    return fail("invalid_scope", "None of the requested scopes are supported");
  }

  return {
    ok: true,
    request: {
      client,
      redirectUri,
      state,
      codeChallenge: challenge,
      scopes,
      resource,
    },
  };
}

export interface ApproveAuthorizationInput {
  request: ValidAuthorizationRequest;
  userId: string;
  companyId: string;
  /** Scopes the user approved; must be a subset of the requested scopes. */
  approvedScopes: string[];
}

/**
 * Records the user's consent (one company, chosen scopes) as a grant and
 * issues a single-use authorization code. Returns the redirect URL.
 */
export async function approveAuthorization(
  db: TPrismaOrTransaction,
  config: OAuthServerConfig,
  input: ApproveAuthorizationInput,
): Promise<{ redirectUrl: string; grantId: string }> {
  const { request, userId, companyId } = input;
  const approved = normalizeScopes(input.approvedScopes).filter((s) =>
    request.scopes.includes(s),
  );
  if (approved.length === 0) {
    throw new OAuthError("invalid_scope", "Select at least one permission");
  }
  const membership = await findActiveMembership(db, userId, companyId);
  if (!membership) {
    throw new OAuthError(
      "access_denied",
      "You are not an active member of this company",
    );
  }

  const existing = await db.oAuthGrant.findFirst({
    where: {
      userId,
      companyId,
      clientId: request.client.id,
      resource: request.resource,
      revokedAt: null,
    },
  });
  const grant = existing
    ? await db.oAuthGrant.update({
        where: { id: existing.id },
        data: { scopes: approved },
      })
    : await db.oAuthGrant.create({
        data: {
          userId,
          companyId,
          clientId: request.client.id,
          resource: request.resource,
          scopes: approved,
        },
      });

  const code = generateSecret("ac");
  await db.oAuthAuthorizationCode.create({
    data: {
      codeHash: hashSecret(code),
      clientId: request.client.id,
      grantId: grant.id,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      codeChallengeMethod: "S256",
      scopes: approved,
      resource: request.resource,
      expiresAt: new Date(
        Date.now() + config.authorizationCodeTtlSeconds * 1000,
      ),
    },
  });

  return {
    grantId: grant.id,
    redirectUrl: buildRedirect(config, request.redirectUri, {
      code,
      state: request.state,
    }),
  };
}

export function denyAuthorization(
  config: OAuthServerConfig,
  request: ValidAuthorizationRequest,
): string {
  return buildRedirect(config, request.redirectUri, {
    error: "access_denied",
    error_description: "The user denied the request",
    state: request.state,
  });
}
