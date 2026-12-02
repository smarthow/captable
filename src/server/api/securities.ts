import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import type { TPrismaOrTransaction } from "@/server/db";
import { LedgerWriteError } from "@/server/transactions/ledger-writer";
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
 * Run a ledger write, mapping writer validation to API errors: edits to posted
 * history → 409, any other ledger validation (authorized shares, pack rules,
 * negative positions) → 400.
 */
export async function withLedgerApiErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LedgerWriteError) {
      const immutable = err.issues.some(
        (i) => i.code === "transactions.posted_immutable",
      );
      throw new ApiError({
        code: immutable ? "NOT_UNIQUE" : "BAD_REQUEST",
        message: err.issues.map((i) => i.message).join(" "),
      });
    }
    throw err;
  }
}
