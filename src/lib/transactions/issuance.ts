/**
 * Pure helpers for mirroring security records (Share, Option, SAFE,
 * convertible note) onto their single ISSUANCE ledger entry.
 */

export type LedgerStatus = "DRAFT" | "PENDING_APPROVAL" | "POSTED";

/**
 * Ledger status of a record's issuance. DRAFT and PENDING records keep a
 * non-posted issuance; any other status (ACTIVE, SIGNED, EXERCISED, EXPIRED,
 * CANCELLED, CONVERTED, REPAID, …) means the security was issued, and later
 * lifecycle events are separate ledger entries.
 */
export function ledgerStatusFor(recordStatus: string): LedgerStatus {
  switch (recordStatus) {
    case "DRAFT":
      return "DRAFT";
    case "PENDING":
      return "PENDING_APPROVAL";
    default:
      return "POSTED";
  }
}

/** Fields that define what was issued; they can't change once posted. */
export const ISSUANCE_MATERIAL_FIELDS = [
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

export type IssuanceMaterialField = (typeof ISSUANCE_MATERIAL_FIELDS)[number];

/** Comparable form: dates as ISO strings, decimals without trailing zeros. */
function comparable(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value);
  if (/^-?\d+\.\d*$/.test(text)) {
    const trimmed = text.replace(/0+$/, "").replace(/\.$/, "");
    return trimmed === "-0" ? "0" : trimmed;
  }
  return text;
}

/** Material fields whose value differs between a posted entry and the record. */
export function materialChanges(
  posted: Partial<Record<IssuanceMaterialField, unknown>>,
  desired: Partial<Record<IssuanceMaterialField, unknown>>,
): IssuanceMaterialField[] {
  return ISSUANCE_MATERIAL_FIELDS.filter(
    (field) => comparable(posted[field]) !== comparable(desired[field]),
  );
}

const FIELD_LABELS: Record<IssuanceMaterialField, string> = {
  kind: "security type",
  toStakeholderId: "holder",
  shareClassId: "share class",
  equityPlanId: "equity plan",
  quantity: "quantity",
  pricePerShare: "price",
  amount: "amount",
  currency: "currency",
  effectiveDate: "issue date",
};

export function describeMaterialChanges(fields: readonly string[]) {
  return fields
    .map((f) => FIELD_LABELS[f as IssuanceMaterialField] ?? f)
    .join(", ");
}
