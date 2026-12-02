/**
 * Static configuration for the embedded OAuth 2.1 authorization server.
 *
 * The issuer is the app origin; the MCP endpoint is the only protected
 * resource (audience) this server mints tokens for.
 */

export interface OAuthServerConfig {
  /** Authorization server issuer identifier (origin, no trailing slash). */
  issuer: string;
  /** Canonical URI of the MCP resource server (RFC 8707 / RFC 9728). */
  mcpResource: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  authorizationCodeTtlSeconds: number;
  /** How long a fetched Client ID Metadata Document is cached. */
  clientMetadataCacheSeconds: number;
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const AUTHORIZATION_CODE_TTL_SECONDS = 5 * 60;
export const CLIENT_METADATA_CACHE_SECONDS = 60 * 60;

export const MCP_PATH = "/api/mcp";
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/api/oauth/token";
export const REGISTER_PATH = "/api/oauth/register";
export const REVOKE_PATH = "/api/oauth/revoke";

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function createOAuthConfig(baseUrl: string): OAuthServerConfig {
  const issuer = trimTrailingSlash(new URL(baseUrl).toString());
  return {
    issuer,
    mcpResource: `${issuer}${MCP_PATH}`,
    accessTokenTtlSeconds: ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlSeconds: REFRESH_TOKEN_TTL_SECONDS,
    authorizationCodeTtlSeconds: AUTHORIZATION_CODE_TTL_SECONDS,
    clientMetadataCacheSeconds: CLIENT_METADATA_CACHE_SECONDS,
  };
}

/**
 * Canonicalizes a resource indicator for comparison (RFC 8707 §2,
 * MCP authorization spec "canonical server URI"): lower-case scheme and host,
 * no fragment, no trailing slash. Returns null for anything that is not an
 * absolute http(s) URI.
 */
export function canonicalResource(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.hash) return null;
  url.hash = "";
  return trimTrailingSlash(url.toString());
}
