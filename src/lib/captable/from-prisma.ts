import type { SecurityTransaction } from "@prisma/client";
import { type DecimalLike, toDecimalOrNull } from "./decimal";
import type { LedgerEntry } from "./types";

/**
 * Map a Prisma `SecurityTransaction` row to an engine `LedgerEntry`.
 *
 * When the row's `currency` differs from the company's functional currency,
 * pass the stored FX result as `amountInFunctionalCurrency` (for rows linked to
 * an Investment, that is `Investment.amount`, already in functional currency;
 * otherwise `originalAmount × fxRate` of the source record). Without it the
 * amount is reported per currency but left out of functional totals.
 */
export function ledgerEntryFromPrisma(
  row: SecurityTransaction,
  fx: { amountInFunctionalCurrency?: DecimalLike | null } = {},
): LedgerEntry {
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
    amountInFunctionalCurrency: toDecimalOrNull(fx.amountInFunctionalCurrency),
  };
}
