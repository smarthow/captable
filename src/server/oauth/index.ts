import "server-only";
import { env } from "@/env";
import { db } from "@/server/db";
import { createOAuthConfig } from "./config";
import type { OAuthHandlerDeps } from "./handlers";

/** Runtime wiring: the app origin is the issuer; /api/mcp is the only audience. */
export const oauthConfig = createOAuthConfig(env.NEXTAUTH_URL);

export const oauthDeps: OAuthHandlerDeps = { db, config: oauthConfig };
