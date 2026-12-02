import "server-only";
import { env } from "@/env";
import { db } from "@/server/db";
import { type OAuthServerConfig, createOAuthConfig } from "./config";
import type { OAuthHandlerDeps } from "./handlers";

let cached: OAuthServerConfig | undefined;

/**
 * Runtime wiring: the app origin is the issuer; /api/mcp is the only audience.
 * Lazy so that `next build` (which imports route modules without runtime env)
 * does not need NEXTAUTH_URL.
 */
export function getOAuthConfig(): OAuthServerConfig {
  cached ??= createOAuthConfig(env.NEXTAUTH_URL);
  return cached;
}

export function getOAuthDeps(): OAuthHandlerDeps {
  return { db, config: getOAuthConfig() };
}
