import type {
  FlowSecurityKind,
  TransactionType,
  ValidationIssue,
} from "./types";

/**
 * Wire shapes returned by the transactions service to the UI, REST API and
 * MCP. Quantities (BigInt) and money (Decimal) travel as strings so every
 * transport serializes them identically and without precision loss. All
 * derived numbers (totals, available quantities) are computed server-side.
 */

export interface PartyRef {
  id: string;
  name: string;
}

export interface LedgerRowDto {
  id: string;
  type: TransactionType;
  effectiveDate: Date;
  approvalDate: Date | null;
  createdAt: Date;
  quantity: string;
  pricePerShare: string | null;
  /** quantity × pricePerShare, computed with Decimal by the service. */
  totalAmount: string | null;
  currency: string;
  certificateNumber: string | null;
  cancelledCertificateNumber: string | null;
  reversalOfId: string | null;
  reversedById: string | null;
  security: {
    kind: string;
    id: string;
    /** Certificate or grant identifier shown to users. */
    label: string;
  } | null;
  shareClass: PartyRef | null;
  equityPlan: PartyRef | null;
  /**
   * Display parties: who the units move from and to. `null` means the
   * company (e.g. `from` of an issuance, `to` of a cancellation).
   */
  from: PartyRef | null;
  to: PartyRef | null;
  /** Entry this one derives from (e.g. the exercise behind a share issuance). */
  parentTransactionId: string | null;
  document: PartyRef | null;
  createdBy: PartyRef | null;
  notes: string | null;
}

export interface LedgerPageDto {
  items: LedgerRowDto[];
  nextCursor: string | null;
}

/** A security a flow can act on, with engine-computed availability. */
export interface HoldingOptionDto {
  kind: FlowSecurityKind;
  id: string;
  label: string;
  stakeholder: PartyRef;
  shareClass: PartyRef | null;
  equityPlan: PartyRef | null;
  outstanding: string;
  vestedOutstanding: string;
  unvestedOutstanding: string;
  currency: string;
  expirationDate: Date | null;
}

export interface LedgerReferenceDataDto {
  stakeholders: PartyRef[];
  shareClasses: (PartyRef & { certificatePrefix: string })[];
  equityPlans: PartyRef[];
  documents: PartyRef[];
  holdings: HoldingOptionDto[];
  /** Whether the current member may record transactions. */
  canCreate: boolean;
}

export type TransactionMutationResult =
  | {
      success: true;
      message: string;
      transactionIds: string[];
      warnings: ValidationIssue[];
    }
  | { success: false; message: string; issues: ValidationIssue[] };
