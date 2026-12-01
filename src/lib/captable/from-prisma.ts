import type { SecurityTransaction } from "@prisma/client";
import { toDecimalOrNull } from "./decimal";
import type { LedgerEntry } from "./types";

/** Map a Prisma `SecurityTransaction` row to an engine `LedgerEntry`. */
export function ledgerEntryFromPrisma(row: SecurityTransaction): LedgerEntry {
  return {
    id: row.id,
    sequence: row.sequence,
    type: row.type,
    kind: row.kind,
    status: row.status,
    effectiveDate: row.effectiveDate,
    quantity: row.quantity,
    pricePerShare: toDecimalOrNull(row.pricePerShare),
    amount: toDecimalOrNull(row.amount),
    currency: row.currency,
    splitNumerator: row.splitNumerator,
    splitDenominator: row.splitDenominator,
    fromStakeholderId: row.fromStakeholderId,
    toStakeholderId: row.toStakeholderId,
    shareClassId: row.shareClassId,
    equityPlanId: row.equityPlanId,
    shareId: row.shareId,
    optionId: row.optionId,
    safeId: row.safeId,
    convertibleNoteId: row.convertibleNoteId,
    investmentId: row.investmentId,
    fundingRoundId: row.fundingRoundId,
    certificateNumber: row.certificateNumber,
    reversalOfId: row.reversalOfId,
    parentTransactionId: row.parentTransactionId,
  };
}
