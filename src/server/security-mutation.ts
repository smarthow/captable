import { ForbiddenError } from "@/lib/rbac/authorize";
import { LedgerImmutableError } from "./ledger";

/**
 * User-facing message for errors that security mutations should surface as-is
 * (permission denied, posted ledger history). Returns null for anything else.
 */
export function securityMutationErrorMessage(err: unknown): string | null {
  if (err instanceof LedgerImmutableError) return err.message;
  if (err instanceof ForbiddenError) {
    return "You don't have permission to change securities in this company.";
  }
  return null;
}
