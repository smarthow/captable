/**
 * Glue between the security record flows (tRPC / REST) and the single ledger
 * writer (`@/server/transactions/ledger-writer`). No ledger writes here.
 */
import { ForbiddenError } from "@/lib/rbac/authorize";
import {
  LedgerWriteError,
  type SyncSecurityIssuanceInput,
  type WriterActor,
  ledgerStatusFor,
} from "@/server/transactions/ledger-writer";
import type { Option, Safe, Share } from "@prisma/client";

export type IssuanceActor = WriterActor;

export const shareIssuanceInput = (
  share: Share,
  actor: IssuanceActor,
): SyncSecurityIssuanceInput => ({
  ...actor,
  kind: "SHARE",
  sourceId: share.id,
  status: ledgerStatusFor(share.status),
  stakeholderId: share.stakeholderId,
  shareClassId: share.shareClassId,
  quantity: share.quantity,
  pricePerShare: share.pricePerShare,
  amount: share.capitalContribution,
  currency: share.currency,
  effectiveDate: share.issueDate,
  boardApprovalDate: share.boardApprovalDate,
});

export const optionIssuanceInput = (
  option: Option,
  actor: IssuanceActor,
): SyncSecurityIssuanceInput => ({
  ...actor,
  kind: "OPTION",
  sourceId: option.id,
  status: ledgerStatusFor(option.status),
  stakeholderId: option.stakeholderId,
  equityPlanId: option.equityPlanId,
  quantity: option.quantity,
  pricePerShare: option.exercisePrice,
  currency: option.currency,
  effectiveDate: option.issueDate,
  boardApprovalDate: option.boardApprovalDate,
});

export const safeIssuanceInput = (
  safe: Safe,
  actor: IssuanceActor,
): SyncSecurityIssuanceInput => ({
  ...actor,
  kind: "SAFE",
  sourceId: safe.id,
  status: ledgerStatusFor(safe.status),
  stakeholderId: safe.stakeholderId,
  quantity: 0n,
  amount: safe.capital,
  currency: safe.currency,
  effectiveDate: safe.issueDate,
  boardApprovalDate: safe.boardApprovalDate,
});

/**
 * User-facing message for errors that security mutations should surface as-is
 * (permission denied, ledger validation such as posted history or authorized
 * shares). Returns null for anything else.
 */
export function securityMutationErrorMessage(err: unknown): string | null {
  if (err instanceof LedgerWriteError) {
    return err.issues.map((i) => i.message).join(" ");
  }
  if (err instanceof ForbiddenError) {
    return "You don't have permission to change securities in this company.";
  }
  return null;
}
