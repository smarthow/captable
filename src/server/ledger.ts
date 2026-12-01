/**
 * Ledger writes for existing issuance flows (shares, options, SAFEs, notes).
 *
 * Every security record has exactly one ISSUANCE row in `SecurityTransaction`,
 * written in the same DB transaction as the record itself:
 *  - DRAFT / PENDING records keep a non-posted ISSUANCE that mirrors the record
 *    on every edit (the append-only trigger allows changing non-posted rows).
 *  - Once POSTED, the issuance is immutable: edits that would change what was
 *    issued (holder, class/plan, quantity, price, amount, currency, date) are
 *    rejected with `LedgerImmutableError` — record a ledger transaction
 *    (cancellation, transfer, …) instead. Deleting the record is rejected too.
 */
import type {
  ConvertibleNote,
  Option,
  Prisma,
  Safe,
  SecurityTransactionStatusEnum,
  Share,
} from "@prisma/client";
import type { TPrismaOrTransaction } from "./db";

/** User-facing error: the change would rewrite posted ledger history. */
export class LedgerImmutableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerImmutableError";
  }
}

type IssuanceData = Prisma.SecurityTransactionUncheckedCreateInput;

type SourceKey =
  | { shareId: string }
  | { optionId: string }
  | { safeId: string }
  | { convertibleNoteId: string };

/** Map a security record status onto the ledger status of its issuance. */
export function ledgerStatusFor(
  status: string,
): SecurityTransactionStatusEnum {
  switch (status) {
    case "DRAFT":
      return "DRAFT";
    case "PENDING":
      return "PENDING_APPROVAL";
    default:
      // ACTIVE, SIGNED, EXERCISED, EXPIRED, CANCELLED, CONVERTED, REPAID: the
      // security was issued; later lifecycle events are separate ledger rows.
      return "POSTED";
  }
}

const MATERIAL_FIELDS = [
  "kind",
  "toStakeholderId",
  "shareClassId",
  "equityPlanId",
  "quantity",
  "pricePerShare",
  "amount",
  "currency",
  "effectiveDate",
] as const;

const asComparable = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object" && "toFixed" in (v as object)) {
    // Decimal: compare numerically so 1 and 1.000 are equal.
    return (v as { toString(): string }).toString().replace(/\.?0+$/, "");
  }
  return String(v).replace(/^(-?\d+)\.0+$/, "$1");
};

/** Fields of `desired` that differ from the posted `existing` row. */
export function materialChanges(
  existing: Record<string, unknown>,
  desired: Record<string, unknown>,
): string[] {
  return MATERIAL_FIELDS.filter(
    (f) => asComparable(existing[f]) !== asComparable(desired[f]),
  );
}

/**
 * Create or re-sync the ISSUANCE row for one security record.
 * Throws `LedgerImmutableError` if a POSTED issuance would change.
 */
export async function syncIssuance(
  tx: TPrismaOrTransaction,
  source: SourceKey,
  desired: IssuanceData,
): Promise<void> {
  const existing = await tx.securityTransaction.findFirst({
    where: {
      ...source,
      companyId: desired.companyId,
      type: "ISSUANCE",
      parentTransactionId: null,
      reversalOfId: null,
    },
  });

  if (!existing) {
    await tx.securityTransaction.create({ data: desired });
    return;
  }

  if (existing.status === "POSTED") {
    const changed = materialChanges(
      existing as unknown as Record<string, unknown>,
      desired as unknown as Record<string, unknown>,
    );
    if (desired.status !== "POSTED") changed.push("status");
    if (changed.length > 0) {
      throw new LedgerImmutableError(
        `This security is already issued on the ledger, so ${changed.join(", ")} can't be edited. Record a cancellation, transfer or correction transaction instead.`,
      );
    }
    return;
  }

  // Not posted yet: mirror the record (the trigger allows this).
  const { companyId: _c, createdById: _by, ...rest } = desired;
  await tx.securityTransaction.update({
    where: { id: existing.id },
    data: rest,
  });
}

/**
 * Remove the ledger rows of a security that is being deleted. Only allowed
 * while nothing about it has been posted.
 */
export async function removeSecurityLedger(
  tx: TPrismaOrTransaction,
  companyId: string,
  source: SourceKey,
): Promise<void> {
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

interface IssuanceMeta {
  /** Member who recorded the issuance. */
  createdById?: string | null;
}

export function shareIssuance(share: Share, meta: IssuanceMeta = {}): IssuanceData {
  return {
    companyId: share.companyId,
    type: "ISSUANCE",
    kind: "SHARE",
    status: ledgerStatusFor(share.status),
    effectiveDate: share.issueDate,
    quantity: share.quantity,
    pricePerShare: share.pricePerShare,
    amount: share.capitalContribution,
    currency: share.currency,
    toStakeholderId: share.stakeholderId,
    shareClassId: share.shareClassId,
    shareId: share.id,
    boardApprovalDate: share.boardApprovalDate,
    createdById: meta.createdById ?? null,
  };
}

export function optionIssuance(
  option: Option,
  meta: IssuanceMeta = {},
): IssuanceData {
  return {
    companyId: option.companyId,
    type: "ISSUANCE",
    kind: "OPTION",
    status: ledgerStatusFor(option.status),
    effectiveDate: option.issueDate,
    quantity: option.quantity,
    pricePerShare: option.exercisePrice,
    currency: option.currency,
    toStakeholderId: option.stakeholderId,
    equityPlanId: option.equityPlanId,
    optionId: option.id,
    boardApprovalDate: option.boardApprovalDate,
    createdById: meta.createdById ?? null,
  };
}

export function safeIssuance(safe: Safe, meta: IssuanceMeta = {}): IssuanceData {
  return {
    companyId: safe.companyId,
    type: "ISSUANCE",
    kind: "SAFE",
    status: ledgerStatusFor(safe.status),
    effectiveDate: safe.issueDate,
    quantity: 0n,
    amount: safe.capital,
    currency: safe.currency,
    toStakeholderId: safe.stakeholderId,
    safeId: safe.id,
    boardApprovalDate: safe.boardApprovalDate,
    createdById: meta.createdById ?? null,
  };
}

export function convertibleNoteIssuance(
  note: ConvertibleNote,
  meta: IssuanceMeta = {},
): IssuanceData {
  return {
    companyId: note.companyId,
    type: "ISSUANCE",
    kind: "CONVERTIBLE_NOTE",
    status: ledgerStatusFor(note.status),
    effectiveDate: note.issueDate,
    quantity: 0n,
    amount: note.capital,
    currency: note.currency,
    toStakeholderId: note.stakeholderId,
    convertibleNoteId: note.id,
    boardApprovalDate: note.boardApprovalDate,
    createdById: meta.createdById ?? null,
  };
}
