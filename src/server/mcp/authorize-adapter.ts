import { RBAC } from "@/lib/rbac";
import type { TActions } from "@/lib/rbac/actions";
import { permissionSchema } from "@/lib/rbac/schema";
import type { TSubjects } from "@/lib/rbac/subjects";
import type { TPrismaOrTransaction } from "@/server/db";
import type { VerifiedAccessToken } from "@/server/oauth/tokens";
import { z } from "zod";

/**
 * TEMPORARY bridge to W3's single authorization helper:
 *
 *   authorize(actor, subject, action, companyId, { tx })
 *   actor = { type: "delegated", userId, clientId, scopes }
 *
 * This is the ONLY place the MCP server asks "may this connection do X?".
 * When W3's contract merges, the body of `createAuthorizer` becomes:
 *
 *   const actor = { type: "delegated", userId: auth.userId, clientId: auth.clientId, scopes: auth.scopes };
 *   return async (subject, action) =>
 *     (await authorize(actor, subject, action, auth.companyId, { tx: db })).allowed;
 *
 * Until then it evaluates the member's current role with the existing RBAC
 * (ADMIN = everything; custom roles = their stored permissions). Subjects W3
 * introduces (securities, captable, …) are not grantable to custom roles yet,
 * so they are denied for custom roles (deny by default). Token scopes are
 * checked by the caller (src/server/mcp/server.ts).
 */
export type McpSubject =
  | TSubjects
  | "securities"
  | "captable"
  | "fundraise"
  | "transactions"
  | "reports"
  | "company-settings";

export type McpAction = Exclude<TActions, "*">;

/** Re-evaluated on every call: reflects the member's role at call time. */
export type Authorizer = (
  subject: McpSubject,
  action: McpAction,
) => Promise<boolean>;

export function createAuthorizer(
  db: TPrismaOrTransaction,
  auth: VerifiedAccessToken,
): Authorizer {
  return async (subject, action) => {
    const member = await db.member.findFirst({
      where: {
        userId: auth.userId,
        companyId: auth.companyId,
        status: "ACTIVE",
        isOnboarded: true,
      },
      select: { role: true, customRoleId: true },
    });
    if (!member) return false;
    if (member.role === "ADMIN") return true;
    if (member.role !== "CUSTOM" || !member.customRoleId) return false;

    const role = await db.customRole.findFirst({
      where: { id: member.customRoleId, companyId: auth.companyId },
      select: { permissions: true },
    });
    const parsed = z.array(permissionSchema).safeParse(role?.permissions);
    if (!parsed.success) return false;
    const actions = RBAC.normalizePermissionsMap(parsed.data).get(
      subject as TSubjects,
    );
    return !!actions && (actions.includes(action) || actions.includes("*"));
  };
}
