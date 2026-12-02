/**
 * Pure authorization policy shared by the UI, the REST API and the MCP server.
 * No I/O here — see `authorize.ts` for the database-backed helper.
 */
import type { TActions } from "./actions";
import type { TPermission } from "./schema";
import { SUBJECTS, type TSubjects } from "./subjects";

/** A concrete action being checked (never the wildcard). */
export type TAuthorizeAction = Exclude<TActions, "*">;

/**
 * Who is acting.
 * - `user`: a signed-in human using the web app.
 * - `api-token`: the public REST API, authenticated with a personal access token.
 * - `delegated`: an OAuth client (e.g. an MCP agent) acting for `userId`.
 *   Effective permission = token scopes ∩ the user's role in the company.
 */
export type Actor =
  | { type: "user"; userId: string }
  | { type: "api-token"; userId: string; tokenId?: string }
  | {
      type: "delegated";
      userId: string;
      clientId: string;
      scopes: readonly string[];
    };

/** Does the role's permission set grant `action` on `subject`? Deny by default. */
export function isActionAllowed(
  permissions: readonly TPermission[],
  subject: TSubjects,
  action: TAuthorizeAction,
): boolean {
  return permissions.some(
    (p) =>
      p.subject === subject &&
      (p.actions.includes("*") || p.actions.includes(action)),
  );
}

/** Plural/legacy scope names mapped onto RBAC subjects. */
const SCOPE_SUBJECT_ALIASES: Record<string, TSubjects> = {
  stakeholders: "stakeholder",
  settings: "company-settings",
};

const WRITE_ACTIONS: readonly TAuthorizeAction[] = [
  "create",
  "update",
  "delete",
];

/**
 * OAuth scope check. Scope grammar: `<subject>:<read|write|create|update|delete|*>`.
 * `write` grants create, update and delete. Unknown scopes grant nothing.
 */
export function scopeAllows(
  scopes: readonly string[],
  subject: TSubjects,
  action: TAuthorizeAction,
): boolean {
  for (const scope of scopes) {
    const sep = scope.lastIndexOf(":");
    if (sep <= 0) continue;
    const rawSubject = scope.slice(0, sep);
    const verb = scope.slice(sep + 1);
    const scopeSubject =
      SCOPE_SUBJECT_ALIASES[rawSubject] ??
      (SUBJECTS as readonly string[]).find((s) => s === rawSubject);
    if (scopeSubject !== subject) continue;
    if (verb === "*" || verb === action) return true;
    if (verb === "write" && WRITE_ACTIONS.includes(action)) return true;
  }
  return false;
}

export type PolicyDecision =
  | { allowed: true }
  | { allowed: false; reason: "role" | "scope" };

/** Combine the role check with the actor's scopes (when delegated). */
export function decide(
  actor: Actor,
  permissions: readonly TPermission[],
  subject: TSubjects,
  action: TAuthorizeAction,
): PolicyDecision {
  if (!isActionAllowed(permissions, subject, action)) {
    return { allowed: false, reason: "role" };
  }
  if (
    actor.type === "delegated" &&
    !scopeAllows(actor.scopes, subject, action)
  ) {
    return { allowed: false, reason: "scope" };
  }
  return { allowed: true };
}
