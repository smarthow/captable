import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import type { TSubjects } from "@/lib/rbac/subjects";
import type { TPrismaOrTransaction } from "@/server/db";
import type { VerifiedAccessToken } from "@/server/oauth/tokens";

/**
 * The MCP server's only bridge to the shared `authorize()` helper used by the
 * UI and the REST API. The connection acts as a *delegated* actor, so the
 * effective permission is token scopes ∩ the member's CURRENT role in the
 * company the token is bound to, evaluated on every call.
 */
export type McpSubject = TSubjects;
export type McpAction = TAuthorizeAction;

export type Authorizer = (
  subject: McpSubject,
  action: McpAction,
) => Promise<boolean>;

export function createAuthorizer(
  db: TPrismaOrTransaction,
  auth: VerifiedAccessToken,
): Authorizer {
  const actor = {
    type: "delegated",
    userId: auth.userId,
    clientId: auth.clientId,
    scopes: auth.scopes,
  } as const;
  return async (subject, action) =>
    (await authorize(actor, subject, action, auth.companyId, { tx: db }))
      .allowed;
}
