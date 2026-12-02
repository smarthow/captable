import "server-only";

import type { DecimalLike } from "@/lib/captable/decimal";
import { toDecimalOrNull } from "@/lib/captable/decimal";
import { ForbiddenError } from "@/lib/rbac/authorize";
import {
  type LedgerStatus,
  describeMaterialChanges,
  ledgerStatusFor,
  materialChanges,
} from "@/lib/transactions/issuance";
import type {
  LedgerEntryDraft,
  ValidationIssue,
} from "@/lib/transactions/types";
import type { PrismaTransactionalClient } from "@/server/db";
import type { ConvertibleNote, Option, Safe, Share } from "@prisma/client";
import {
  LedgerWriteError,
  type WriterActor,
  resolveActor,
} from "./ledger-writer";
import { appendLedgerEntries, lockCompanyLedger } from "./service";

/**
 * Keeps the single ISSUANCE entry of a security record (Share, Option, SAFE,
 * convertible note) in sync with the record, through the ledger writer:
 *
 *  - DRAFT / PENDING records keep a non-posted issuance that mirrors every
 *    edit (non-posted rows are outside the projection and may change).
 *  - When the record becomes issued, its issuance is POSTED through
 *    `appendLedgerEntries`: per-company lock, engine replay, pack +
 *    authorized-shares checks and Audit, like every other ledger write.
 *  - A POSTED issuance is immutable: edits to what was issued throw
 *    `LedgerImmutableError`; record a cancellation, transfer or reversal.
 */

/** The change would rewrite posted ledger history (REST 409). */
export const POSTED_IMMUTABLE_CODE = "core.posted_immutable";

/**
 * The change would rewrite posted ledger history (REST 409). A
 * `LedgerWriteError` with a single `core.posted_immutable` issue, so callers
 * that only handle `LedgerWriteError` still get a structured error.
 */
export class LedgerImmutableError extends LedgerWriteError {
  constructor(message: string, field?: string) {
    super([{ code: POSTED_IMMUTABLE_CODE, message, field, severity: "error" }]);
    this.name = "LedgerImmutableError";
  }
}

export type SecuritySource =
  | { shareId: string }
  | { optionId: string }
  | { safeId: string }
  | { convertibleNoteId: string };

/** What a record issued, in ledger terms. */
export interface IssuanceSpec {
  kind: "SHARE" | "OPTION" | "SAFE" | "CONVERTIBLE_NOTE";
  status: LedgerStatus;
  effectiveDate: Date;
  quantity: bigint;
  pricePerShare: DecimalLike | null;
  amount: DecimalLike | null;
  currency: string;
  toStakeholderId: string;
  shareClassId?: string | null;
  equityPlanId?: string | null;
  boardApprovalDate?: Date | null;
  /** Certificate already printed on the record (legacy Share.certificateId). */
  certificateNumber?: string | null;
  documentId?: string | null;
}

export function shareIssuance(share: Share): IssuanceSpec {
  return {
    kind: "SHARE",
    status: ledgerStatusFor(share.status),
    effectiveDate: share.issueDate,
    quantity: share.quantity,
    pricePerShare: share.pricePerShare,
    amount: share.capitalContribution,
    currency: share.currency,
    toStakeholderId: share.stakeholderId,
    shareClassId: share.shareClassId,
    boardApprovalDate: share.boardApprovalDate,
    certificateNumber: share.certificateId,
  };
}

export function optionIssuance(option: Option): IssuanceSpec {
  return {
    kind: "OPTION",
    status: ledgerStatusFor(option.status),
    effectiveDate: option.issueDate,
    quantity: option.quantity,
    pricePerShare: option.exercisePrice,
    amount: null,
    currency: option.currency,
    toStakeholderId: option.stakeholderId,
    equityPlanId: option.equityPlanId,
    boardApprovalDate: option.boardApprovalDate,
  };
}

export function safeIssuance(safe: Safe): IssuanceSpec {
  return {
    kind: "SAFE",
    status: ledgerStatusFor(safe.status),
    effectiveDate: safe.issueDate,
    quantity: 0n,
    pricePerShare: null,
    amount: safe.capital,
    currency: safe.currency,
    toStakeholderId: safe.stakeholderId,
    boardApprovalDate: safe.boardApprovalDate,
  };
}

export function convertibleNoteIssuance(note: ConvertibleNote): IssuanceSpec {
  return {
    kind: "CONVERTIBLE_NOTE",
    status: ledgerStatusFor(note.status),
    effectiveDate: note.issueDate,
    quantity: 0n,
    pricePerShare: null,
    amount: note.capital,
    currency: note.currency,
    toStakeholderId: note.stakeholderId,
    boardApprovalDate: note.boardApprovalDate,
  };
}

const sourceLink = (source: SecuritySource) => ({
  shareId: "shareId" in source ? source.shareId : null,
  optionId: "optionId" in source ? source.optionId : null,
  safeId: "safeId" in source ? source.safeId : null,
  convertibleNoteId:
    "convertibleNoteId" in source ? source.convertibleNoteId : null,
});

function rowData(spec: IssuanceSpec, source: SecuritySource) {
  return {
    type: "ISSUANCE" as const,
    kind: spec.kind,
    effectiveDate: spec.effectiveDate,
    quantity: spec.quantity,
    pricePerShare: toDecimalOrNull(spec.pricePerShare),
    amount: toDecimalOrNull(spec.amount),
    currency: spec.currency,
    toStakeholderId: spec.toStakeholderId,
    fromStakeholderId: null,
    shareClassId: spec.shareClassId ?? null,
    equityPlanId: spec.equityPlanId ?? null,
    boardApprovalDate: spec.boardApprovalDate ?? null,
    documentId: spec.documentId ?? null,
    ...sourceLink(source),
  };
}

/**
 * Create or re-sync the ISSUANCE entry of one security record. Returns the
 * entry id and its status. Throws `LedgerImmutableError` (posted history
 * would change) or `LedgerWriteError` (posting failed validation).
 */
export async function syncSecurityIssuance(
  tx: PrismaTransactionalClient,
  actorInput: WriterActor,
  source: SecuritySource,
  spec: IssuanceSpec,
): Promise<{ transactionId: string; status: LedgerStatus }> {
  const companyId = actorInput.companyId;
  // Serialize with every other ledger write of the company (mirror/delete
  // paths included), so the posted check below can't race a concurrent post.
  await lockCompanyLedger(tx, companyId);
  const existing = await tx.securityTransaction.findFirst({
    where: {
      ...source,
      companyId,
      type: "ISSUANCE",
      parentTransactionId: null,
      reversalOfId: null,
    },
    orderBy: { sequence: "desc" },
  });

  if (existing?.status === "POSTED") {
    const changed: string[] = materialChanges(existing, rowData(spec, source));
    if (spec.status !== "POSTED") changed.push("status");
    if (changed.length > 0) {
      throw new LedgerImmutableError(
        `This security is already issued on the ledger, so its ${describeMaterialChanges(
          changed,
        )} can't be edited. Record a cancellation, transfer or reversal instead.`,
      );
    }
    return { transactionId: existing.id, status: "POSTED" };
  }

  const actor = await resolveActor(tx, actorInput);

  if (spec.status !== "POSTED") {
    const data = { ...rowData(spec, source), status: spec.status };
    if (existing) {
      await tx.securityTransaction.update({
        where: { id: existing.id },
        data,
      });
      return { transactionId: existing.id, status: spec.status };
    }
    const created = await tx.securityTransaction.create({
      data: { ...data, companyId, createdById: actor.memberId },
      select: { id: true },
    });
    return { transactionId: created.id, status: spec.status };
  }

  // A hand-typed certificate on the record must not already be on the ledger
  // (unique per company); report it as a validation issue, not a DB error.
  if (spec.certificateNumber) {
    const taken = await tx.securityTransaction.count({
      where: { companyId, certificateNumber: spec.certificateNumber },
    });
    if (taken > 0) {
      throw new LedgerWriteError([
        {
          code: "transactions.certificate_taken",
          message: `Certificate ${spec.certificateNumber} is already recorded on the ledger. Use a different certificate number.`,
          field: "certificateId",
          severity: "error",
        },
      ]);
    }
  }

  // Becoming issued: replace the non-posted mirror with a validated, posted
  // entry written by the ledger writer.
  if (existing) {
    await tx.securityTransaction.delete({ where: { id: existing.id } });
  }

  const row = rowData(spec, source);
  const draft: LedgerEntryDraft = {
    key: "main",
    parentKey: null,
    type: "ISSUANCE",
    kind: spec.kind,
    effectiveDate: row.effectiveDate,
    approvalDate: row.boardApprovalDate,
    documentId: row.documentId,
    shareClassId: row.shareClassId,
    equityPlanId: row.equityPlanId,
    shareId: row.shareId,
    optionId: row.optionId,
    safeId: row.safeId,
    convertibleNoteId: row.convertibleNoteId,
    fromStakeholderId: null,
    toStakeholderId: row.toStakeholderId,
    quantity: row.quantity,
    pricePerShare: row.pricePerShare,
    amount: row.amount,
    currency: row.currency,
    // Legacy records carry their own certificate; others get the next number.
    needsCertificate: spec.kind === "SHARE" && !spec.certificateNumber,
    cancelledCertificateNumber: null,
    reversalOfId: null,
    notes: null,
  };

  const result = await appendLedgerEntries(tx, actor, [draft], {
    message: "Security issued",
    beforeInsert: async () =>
      spec.certificateNumber
        ? { certificateNumber: spec.certificateNumber }
        : undefined,
  });
  if (!result.success) throw new LedgerWriteError(result.issues);
  const [transactionId] = result.transactionIds;
  if (!transactionId) throw new Error("syncSecurityIssuance: no entry created");
  return { transactionId, status: "POSTED" };
}

/**
 * Removes the ledger entries of a security record being deleted. Only
 * allowed while nothing about it is posted; otherwise throws
 * `LedgerImmutableError` (record a cancellation instead).
 */
export async function removeSecurityLedger(
  tx: PrismaTransactionalClient,
  companyId: string,
  source: SecuritySource,
): Promise<void> {
  await lockCompanyLedger(tx, companyId);
  const posted = await tx.securityTransaction.count({
    where: { ...source, companyId, status: "POSTED" },
  });
  if (posted > 0) {
    throw new LedgerImmutableError(
      "This security is already issued on the ledger and can't be deleted. Record a cancellation instead.",
    );
  }
  await tx.securityTransaction.deleteMany({ where: { ...source, companyId } });
}

export interface LedgerErrorResponse {
  /** HTTP status for REST: 403 forbidden, 409 posted history, 422 invalid. */
  status: 403 | 409 | 422;
  code: "FORBIDDEN" | "LEDGER_IMMUTABLE" | "LEDGER_INVALID";
  message: string;
  issues?: ValidationIssue[];
}

/**
 * Maps ledger and permission errors to a user-facing response (tRPC message
 * or REST status). Returns null for anything else, which should be rethrown.
 */
export function ledgerErrorResponse(
  error: unknown,
): LedgerErrorResponse | null {
  if (error instanceof LedgerImmutableError) {
    return { status: 409, code: "LEDGER_IMMUTABLE", message: error.message };
  }
  if (error instanceof LedgerWriteError) {
    return {
      status: 422,
      code: "LEDGER_INVALID",
      message: error.message,
      issues: error.issues,
    };
  }
  if (error instanceof ForbiddenError) {
    return {
      status: 403,
      code: "FORBIDDEN",
      message: "You don't have permission to make this change in this company.",
    };
  }
  return null;
}
