import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import type { TPrismaOrTransaction } from "@/server/db";
import { ledgerErrorResponse } from "@/server/transactions/issuance-sync";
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

/**
 * Run a ledger write, mapping ledger errors to API errors: permission → 403,
 * edits to posted history → 409, failed ledger validation (authorized shares,
 * pack rules, negative positions) → 400.
 */
export async function withLedgerApiErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const mapped = ledgerErrorResponse(err);
    if (!mapped) throw err;
    throw new ApiError({
      code:
        mapped.status === 403
          ? "FORBIDDEN"
          : mapped.status === 409
            ? "NOT_UNIQUE"
            : "BAD_REQUEST",
      message: mapped.message,
    });
  }
}
