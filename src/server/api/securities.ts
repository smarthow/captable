import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import type { TPrismaOrTransaction } from "@/server/db";
import { LedgerImmutableError } from "@/server/ledger";
import { ApiError } from "./error";

/** Require `securities:<action>` for the API token's user (403 otherwise). */
export async function assertApiSecuritiesAccess(
  membership: { userId: string; companyId: string },
  action: TAuthorizeAction,
  tx: TPrismaOrTransaction,
): Promise<void> {
  const result = await authorize(
    { type: "api-token", userId: membership.userId },
    "securities",
    action,
    membership.companyId,
    { tx },
  );
  if (!result.allowed) {
    throw new ApiError({
      code: "FORBIDDEN",
      message: `You are not allowed to ${action} securities in this company`,
    });
  }
}

/** Run a ledger write, mapping posted-history violations to 409. */
export async function withLedgerApiErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LedgerImmutableError) {
      throw new ApiError({ code: "NOT_UNIQUE", message: err.message });
    }
    throw err;
  }
}
