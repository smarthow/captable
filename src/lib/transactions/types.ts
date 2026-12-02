import type { Decimal } from "@/lib/captable/decimal";

/**
 * Ledger entry types. Mirrors `SecurityTransactionTypeEnum` in
 * prisma/schema.prisma (owned by the foundation contract). Kept as a literal
 * tuple so client code can enumerate it without importing Prisma.
 */
export const TRANSACTION_TYPES = [
  "ISSUANCE",
  "TRANSFER",
  "CANCELLATION",
  "REPURCHASE",
  "EXERCISE",
  "CONVERSION",
  "SPLIT",
  "RETURN_TO_POOL",
] as const;

export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** User-initiated flows available from the Transactions screen. */
export const TRANSACTION_FLOWS = [
  "transfer",
  "cancellation",
  "repurchase",
  "exercise",
] as const;

export type TransactionFlow = (typeof TRANSACTION_FLOWS)[number];

/** Security kinds the Transactions flows act on. */
export type FlowSecurityKind = "SHARE" | "OPTION";

/** Every ledger security kind (mirrors `SecurityKindEnum`). */
export type LedgerSecurityKind =
  | FlowSecurityKind
  | "SAFE"
  | "CONVERTIBLE_NOTE"
  | "WARRANT";

/** Prefix of engine security ids for lots created by a ledger entry (e.g. a transfer). */
export const LEDGER_LOT_PREFIX = "tx:";

/**
 * A holder's lot a flow acts upon, as of the flow's effective date.
 * `outstanding` comes from the cap table engine (`positionsAsOf`) and
 * `unvestedOutstanding` from the vesting schedule; this module never derives
 * positions itself.
 */
export interface SourceHolding {
  kind: FlowSecurityKind;
  /** Engine security id: Share.id / Option.id, or `tx:<entryId>` for ledger-created lots. */
  securityId: string;
  stakeholderId: string;
  shareClassId: string | null;
  equityPlanId: string | null;
  /** Certificate (shares) or grant id (options) representing the lot. */
  certificateNumber: string | null;
  outstanding: bigint;
  unvestedOutstanding: bigint;
  /** Options only. */
  expirationDate?: Date | null;
  /** Options only: exercise price in `currency`. */
  exercisePrice?: Decimal | null;
  currency: string;
}

/**
 * An entry to append to the ledger. Entries are never updated or deleted;
 * corrections are new entries with `reversalOfId` pointing at the original.
 */
export interface LedgerEntryDraft {
  /** Local key so drafts of one plan can reference each other before they have ids. */
  key: string;
  /** Key of the draft this one derives from (→ parentTransactionId). */
  parentKey: string | null;
  type: TransactionType;
  kind: LedgerSecurityKind;
  effectiveDate: Date;
  approvalDate: Date | null;
  documentId: string | null;
  shareClassId: string | null;
  equityPlanId: string | null;
  shareId: string | null;
  optionId: string | null;
  /** Source links used by other modules (fundraise, convertibles). */
  safeId?: string | null;
  convertibleNoteId?: string | null;
  investmentId?: string | null;
  fundingRoundId?: string | null;
  /**
   * Debited holder (TRANSFER, CANCELLATION, REPURCHASE, EXERCISE). Per the
   * ledger contract: ISSUANCE credits `to`, TRANSFER moves `from` → `to`.
   */
  fromStakeholderId: string | null;
  /** Credited holder (ISSUANCE, TRANSFER). */
  toStakeholderId: string | null;
  /** Always positive. Direction comes from the type. */
  quantity: bigint;
  pricePerShare: Decimal | null;
  /** quantity × pricePerShare, when a price applies. */
  amount: Decimal | null;
  currency: string;
  /** Allocate the next certificate number of `shareClassId` when persisting. */
  needsCertificate: boolean;
  /** Certificate voided by this entry. */
  cancelledCertificateNumber: string | null;
  reversalOfId: string | null;
  notes: string | null;
}

/** Minimal view of a persisted entry, used to plan reversals. */
export interface LedgerEntryRecord {
  id: string;
  type: TransactionType;
  kind: LedgerSecurityKind;
  effectiveDate: Date;
  shareClassId: string | null;
  equityPlanId: string | null;
  shareId: string | null;
  optionId: string | null;
  fromStakeholderId: string | null;
  toStakeholderId: string | null;
  quantity: bigint;
  pricePerShare: Decimal | null;
  amount: Decimal | null;
  currency: string;
  certificateNumber: string | null;
  reversalOfId: string | null;
  /** Entry this one derives from (e.g. the exercise behind an issuance). */
  parentTransactionId: string | null;
  /** Id of the entry that reverses this one, if any. */
  reversedById: string | null;
}

/**
 * Validation issue. Structurally compatible with the jurisdiction packs'
 * `ValidationIssue`, so pack results merge into the same list.
 */
export interface ValidationIssue {
  /** Stable code: `transactions.*` for these rules, `core.*`/`<pack>.*` from packs. */
  code: string;
  message: string;
  /** Input field the issue relates to, for form error mapping. */
  field?: string;
  severity: "error" | "warning" | "info";
}

export type PlanResult =
  | { ok: true; entries: LedgerEntryDraft[]; warnings: ValidationIssue[] }
  | { ok: false; issues: ValidationIssue[] };
