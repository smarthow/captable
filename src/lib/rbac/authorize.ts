import "server-only";

import { type TPrismaOrTransaction, db as defaultDb } from "@/server/db";
import { BaseError } from "../error/errors/base";
import { getPermissionsForRole } from "./access-control";
import {
  type Actor,
  type PolicyDecision,
  type TAuthorizeAction,
  decide,
} from "./policy";
import type { TPermission } from "./schema";
import type { TSubjects } from "./subjects";

export type { Actor, TAuthorizeAction } from "./policy";

export class ForbiddenError extends BaseError<{
  subject: TSubjects;
  action: TAuthorizeAction;
  companyId: string;
  reason: string;
}> {
  public readonly name = "ForbiddenError";
  public readonly retry = false;
}

export interface AuthorizedMembership {
  memberId: string;
  userId: string;
  companyId: string;
  role: "ADMIN" | "CUSTOM" | null;
  customRoleId: string | null;
}

export type AuthorizeResult =
  | {
      allowed: true;
      membership: AuthorizedMembership;
      permissions: TPermission[];
    }
  | {
      allowed: false;
      reason: "no-membership" | "role-error" | "role" | "scope";
    };

export interface AuthorizeOptions {
  /** Run inside an existing transaction (recommended for mutations). */
  tx?: TPrismaOrTransaction;
}

/**
 * The single authorization entry point for UI (tRPC/server components), the
 * REST API and the MCP server.
 *
 * Resolves the actor's ACTIVE, onboarded membership in `companyId`, loads the
 * role's permissions and checks `action` on `subject`. Delegated (OAuth/MCP)
 * actors are additionally limited by their token scopes. Deny by default:
 * missing membership, unknown role or a subject absent from a custom role all
 * deny.
 */
export async function authorize(
  actor: Actor,
  subject: TSubjects,
  action: TAuthorizeAction,
  companyId: string,
  { tx = defaultDb }: AuthorizeOptions = {},
): Promise<AuthorizeResult> {
  const member = await tx.member.findFirst({
    where: {
      userId: actor.userId,
      companyId,
      status: "ACTIVE",
      isOnboarded: true,
    },
    select: {
      id: true,
      userId: true,
      companyId: true,
      role: true,
      customRoleId: true,
    },
  });

  if (!member) {
    return { allowed: false, reason: "no-membership" };
  }

  const { err, val: permissions } = await getPermissionsForRole({
    role: member.role,
    customRoleId: member.customRoleId,
    companyId,
    tx,
  });

  if (err) {
    return { allowed: false, reason: "role-error" };
  }

  const decision: PolicyDecision = decide(actor, permissions, subject, action);
  if (!decision.allowed) {
    return { allowed: false, reason: decision.reason };
  }

  return {
    allowed: true,
    permissions,
    membership: {
      memberId: member.id,
      userId: member.userId,
      companyId: member.companyId,
      role: member.role,
      customRoleId: member.customRoleId,
    },
  };
}

/** Like `authorize`, but throws `ForbiddenError` when denied. */
export async function assertAuthorized(
  actor: Actor,
  subject: TSubjects,
  action: TAuthorizeAction,
  companyId: string,
  options?: AuthorizeOptions,
): Promise<AuthorizedMembership> {
  const result = await authorize(actor, subject, action, companyId, options);
  if (!result.allowed) {
    throw new ForbiddenError({
      message: `Not allowed to ${action} ${subject}`,
      context: { subject, action, companyId, reason: result.reason },
    });
  }
  return result.membership;
}
