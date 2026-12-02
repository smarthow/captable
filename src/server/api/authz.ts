import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import type { TSubjects } from "@/lib/rbac/subjects";
import type { TPrismaOrTransaction } from "@/server/db";
import { ApiError } from "./error";

interface ApiMembership {
  userId: string;
  companyId?: string;
}

/** The REST actor: the user behind the bearer token or session cookie. */
const actorOf = (membership: ApiMembership) =>
  ({ type: "api-token", userId: membership.userId }) as const;

/**
 * REST authorization: require `<subject>:<action>` for the token's user in
 * `companyId` (default: the membership's company). Throws 403 on deny.
 *
 * When `pathCompanyId` is given, it must match the membership's company
 * (defense in depth on top of the auth middleware's tenant scoping).
 */
export async function assertApiAccess(
  membership: ApiMembership,
  subject: TSubjects,
  action: TAuthorizeAction,
  tx: TPrismaOrTransaction,
  options: { companyId?: string; pathCompanyId?: string } = {},
): Promise<void> {
  const companyId = options.companyId ?? membership.companyId;
  if (
    !companyId ||
    (options.pathCompanyId !== undefined && options.pathCompanyId !== companyId)
  ) {
    throw new ApiError({
      code: "FORBIDDEN",
      message: "You are not allowed to access this company",
    });
  }
  const result = await authorize(
    actorOf(membership),
    subject,
    action,
    companyId,
    {
      tx,
    },
  );
  if (!result.allowed) {
    throw new ApiError({
      code: "FORBIDDEN",
      message: `You are not allowed to ${action} ${subject} in this company`,
    });
  }
}

/** Ids of `companyIds` where the token's user may `<subject>:<action>`. */
export async function filterApiAccessible(
  membership: ApiMembership,
  subject: TSubjects,
  action: TAuthorizeAction,
  companyIds: readonly string[],
  tx: TPrismaOrTransaction,
): Promise<string[]> {
  const results = await Promise.all(
    companyIds.map(async (companyId) => ({
      companyId,
      allowed: (
        await authorize(actorOf(membership), subject, action, companyId, {
          tx,
        })
      ).allowed,
    })),
  );
  return results.filter((r) => r.allowed).map((r) => r.companyId);
}
