import {
  formatScopeParam,
  normalizeScopes,
  parseScopeParam,
} from "@/lib/oauth/scopes";
import type { TPrismaOrTransaction } from "@/server/db";
import type { OAuthClient, OAuthGrant } from "@prisma/client";
import { type OAuthServerConfig, canonicalResource } from "./config";
import { generateSecret, hashSecret, verifyPkceS256 } from "./crypto";
import { OAuthError } from "./errors";
import { type ActiveMembership, findActiveMembership } from "./membership";
import { redirectUriMatches } from "./redirect-uri";

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
  refresh_token?: string;
}

const invalidGrant = (msg: string) => new OAuthError("invalid_grant", msg);

function checkResourceParam(form: URLSearchParams, expected: string) {
  const values = form.getAll("resource");
  if (values.length === 0) return;
  if (values.length > 1 || canonicalResource(values[0] ?? "") !== expected) {
    throw new OAuthError("invalid_target", `resource must be ${expected}`);
  }
}

async function issueTokens(
  db: TPrismaOrTransaction,
  config: OAuthServerConfig,
  args: {
    client: OAuthClient;
    grantId: string;
    familyId: string;
    scopes: string[];
    resource: string;
  },
): Promise<TokenResponse> {
  const now = Date.now();
  const accessToken = generateSecret("at");
  await db.oAuthAccessToken.create({
    data: {
      tokenHash: hashSecret(accessToken),
      grantId: args.grantId,
      familyId: args.familyId,
      scopes: args.scopes,
      resource: args.resource,
      expiresAt: new Date(now + config.accessTokenTtlSeconds * 1000),
    },
  });

  const response: TokenResponse = {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: config.accessTokenTtlSeconds,
    scope: formatScopeParam(args.scopes),
  };

  if (args.client.grantTypes.includes("refresh_token")) {
    const refreshToken = generateSecret("rt");
    await db.oAuthRefreshToken.create({
      data: {
        tokenHash: hashSecret(refreshToken),
        grantId: args.grantId,
        familyId: args.familyId,
        scopes: args.scopes,
        resource: args.resource,
        expiresAt: new Date(now + config.refreshTokenTtlSeconds * 1000),
      },
    });
    response.refresh_token = refreshToken;
  }
  return response;
}

/** Revokes every access and refresh token in a token family. */
export async function revokeFamily(db: TPrismaOrTransaction, familyId: string) {
  const now = new Date();
  await db.oAuthRefreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: now },
  });
  await db.oAuthAccessToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: now },
  });
}

/** Revokes a grant (user disconnected the app) and all of its tokens. */
export async function revokeGrant(db: TPrismaOrTransaction, grantId: string) {
  const now = new Date();
  await db.oAuthGrant.updateMany({
    where: { id: grantId, revokedAt: null },
    data: { revokedAt: now },
  });
  await db.oAuthRefreshToken.updateMany({
    where: { grantId, revokedAt: null },
    data: { revokedAt: now },
  });
  await db.oAuthAccessToken.updateMany({
    where: { grantId, revokedAt: null },
    data: { revokedAt: now },
  });
}

async function requireUsableGrant(
  db: TPrismaOrTransaction,
  grant: OAuthGrant,
): Promise<ActiveMembership> {
  if (grant.revokedAt) throw invalidGrant("The grant has been revoked");
  const membership = await findActiveMembership(
    db,
    grant.userId,
    grant.companyId,
  );
  if (!membership) {
    throw invalidGrant("The user is no longer an active member of the company");
  }
  return membership;
}

/** grant_type=authorization_code (OAuth 2.1 §4.1.3) with mandatory PKCE. */
export async function exchangeAuthorizationCode(
  db: TPrismaOrTransaction,
  config: OAuthServerConfig,
  client: OAuthClient,
  form: URLSearchParams,
): Promise<TokenResponse> {
  const code = form.get("code");
  const verifier = form.get("code_verifier");
  const redirectUri = form.get("redirect_uri");
  if (!code) throw new OAuthError("invalid_request", "code is required");
  if (!verifier)
    throw new OAuthError("invalid_request", "code_verifier is required");

  const record = await db.oAuthAuthorizationCode.findUnique({
    where: { codeHash: hashSecret(code) },
    include: { grant: true },
  });
  if (!record) throw invalidGrant("Invalid authorization code");

  // Single use: atomically mark consumed. A replay revokes everything the
  // code produced (OAuth 2.1 §4.1.3, "authorization code reuse").
  const consumed = await db.oAuthAuthorizationCode.updateMany({
    where: { id: record.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count !== 1) {
    await revokeFamily(db, record.id);
    throw invalidGrant("Authorization code was already used");
  }
  if (record.expiresAt.getTime() < Date.now()) {
    throw invalidGrant("Authorization code expired");
  }
  if (record.clientId !== client.id) {
    throw invalidGrant("Authorization code was issued to another client");
  }
  if (!redirectUri || !redirectUriMatches([record.redirectUri], redirectUri)) {
    throw invalidGrant("redirect_uri does not match the authorization request");
  }
  if (!verifyPkceS256(verifier, record.codeChallenge)) {
    throw invalidGrant("PKCE verification failed");
  }
  checkResourceParam(form, record.resource);
  await requireUsableGrant(db, record.grant);

  return issueTokens(db, config, {
    client,
    grantId: record.grantId,
    familyId: record.id,
    scopes: record.scopes,
    resource: record.resource,
  });
}

/** grant_type=refresh_token with rotation and reuse detection (OAuth 2.1 §4.3, §6.1). */
export async function refreshAccessToken(
  db: TPrismaOrTransaction,
  config: OAuthServerConfig,
  client: OAuthClient,
  form: URLSearchParams,
): Promise<TokenResponse> {
  const token = form.get("refresh_token");
  if (!token)
    throw new OAuthError("invalid_request", "refresh_token is required");
  if (!client.grantTypes.includes("refresh_token")) {
    throw new OAuthError(
      "unauthorized_client",
      "Client may not use refresh_token",
    );
  }

  const record = await db.oAuthRefreshToken.findUnique({
    where: { tokenHash: hashSecret(token) },
    include: { grant: true },
  });
  if (!record || record.grant.clientId !== client.id) {
    throw invalidGrant("Invalid refresh token");
  }
  if (record.revokedAt) throw invalidGrant("Refresh token revoked");
  if (record.rotatedAt) {
    // A rotated token was presented again: assume theft, kill the family.
    await revokeFamily(db, record.familyId);
    throw invalidGrant("Refresh token reuse detected; the session was revoked");
  }
  if (record.expiresAt.getTime() < Date.now()) {
    throw invalidGrant("Refresh token expired");
  }
  // Validate everything BEFORE rotating, so a malformed request does not
  // burn a valid refresh token.
  checkResourceParam(form, record.resource);
  await requireUsableGrant(db, record.grant);

  let scopes = record.scopes.filter((s) => record.grant.scopes.includes(s));
  const requested = parseScopeParam(form.get("scope"));
  if (requested.length) {
    const narrowed = normalizeScopes(requested);
    if (
      narrowed.length !== requested.length ||
      narrowed.some((s) => !scopes.includes(s))
    ) {
      throw new OAuthError(
        "invalid_scope",
        "Requested scope exceeds the original grant",
      );
    }
    scopes = narrowed;
  }
  if (scopes.length === 0) throw invalidGrant("No scopes remain on this grant");

  const rotated = await db.oAuthRefreshToken.updateMany({
    where: { id: record.id, rotatedAt: null, revokedAt: null },
    data: { rotatedAt: new Date() },
  });
  if (rotated.count !== 1) {
    // Lost a race with a concurrent use of the same token: treat as reuse.
    await revokeFamily(db, record.familyId);
    throw invalidGrant("Refresh token reuse detected; the session was revoked");
  }

  return issueTokens(db, config, {
    client,
    grantId: record.grantId,
    familyId: record.familyId,
    scopes,
    resource: record.resource,
  });
}

/**
 * RFC 7009 token revocation. Unknown tokens and tokens of other clients are
 * silently ignored (the response is always 200). Revoking a refresh token
 * revokes its whole family, including access tokens.
 */
export async function revokeToken(
  db: TPrismaOrTransaction,
  client: OAuthClient,
  token: string,
): Promise<void> {
  const hash = hashSecret(token);
  const refresh = await db.oAuthRefreshToken.findUnique({
    where: { tokenHash: hash },
    include: { grant: { select: { clientId: true } } },
  });
  if (refresh) {
    if (refresh.grant.clientId === client.id)
      await revokeFamily(db, refresh.familyId);
    return;
  }
  const access = await db.oAuthAccessToken.findUnique({
    where: { tokenHash: hash },
    include: { grant: { select: { clientId: true } } },
  });
  if (access && access.grant.clientId === client.id) {
    await db.oAuthAccessToken.updateMany({
      where: { id: access.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

export interface VerifiedAccessToken {
  tokenId: string;
  grantId: string;
  clientId: string;
  clientName: string;
  userId: string;
  companyId: string;
  /** token scopes ∩ grant scopes (a narrowed re-consent applies immediately). */
  scopes: string[];
  membership: ActiveMembership;
  expiresAt: Date;
}

export type AccessTokenFailure =
  | "missing"
  | "invalid"
  | "expired"
  | "revoked"
  | "wrong_audience"
  | "no_membership";

/**
 * Validates a bearer token presented to the MCP resource. Strict audience:
 * the token must have been minted for exactly `expectedResource`.
 */
export async function verifyAccessToken(
  db: TPrismaOrTransaction,
  token: string | null | undefined,
  expectedResource: string,
): Promise<
  | { ok: true; token: VerifiedAccessToken }
  | { ok: false; reason: AccessTokenFailure }
> {
  if (!token) return { ok: false, reason: "missing" };
  if (!token.startsWith("cto_at_")) return { ok: false, reason: "invalid" };
  const record = await db.oAuthAccessToken.findUnique({
    where: { tokenHash: hashSecret(token) },
    include: { grant: { include: { client: true } } },
  });
  if (!record) return { ok: false, reason: "invalid" };
  if (record.revokedAt || record.grant.revokedAt)
    return { ok: false, reason: "revoked" };
  if (record.expiresAt.getTime() <= Date.now())
    return { ok: false, reason: "expired" };
  if (
    record.resource !== expectedResource ||
    record.grant.resource !== expectedResource
  ) {
    return { ok: false, reason: "wrong_audience" };
  }
  const { grant } = record;
  const membership = await findActiveMembership(
    db,
    grant.userId,
    grant.companyId,
  );
  if (!membership) return { ok: false, reason: "no_membership" };

  if (!grant.lastUsedAt || Date.now() - grant.lastUsedAt.getTime() > 60_000) {
    await db.oAuthGrant.update({
      where: { id: grant.id },
      data: { lastUsedAt: new Date() },
    });
  }

  return {
    ok: true,
    token: {
      tokenId: record.id,
      grantId: grant.id,
      clientId: grant.client.clientId,
      clientName: grant.client.clientName,
      userId: grant.userId,
      companyId: grant.companyId,
      scopes: record.scopes.filter((s) => grant.scopes.includes(s)),
      membership,
      expiresAt: record.expiresAt,
    },
  };
}
