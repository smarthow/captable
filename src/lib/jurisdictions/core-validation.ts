import type { ProposedTransaction, ValidationIssue } from "./types";

const err = (code: string, message: string, field?: string): ValidationIssue => ({
  code: `core.${code}`,
  severity: "error",
  message,
  ...(field ? { field } : {}),
});

/**
 * Jurisdiction-agnostic structural checks for a proposed ledger entry. Every
 * pack should include these (GENERIC returns exactly these).
 */
export function validateTransactionStructure(
  tx: ProposedTransaction,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (tx.quantity < 0n) {
    issues.push(err("negative_quantity", "Quantity cannot be negative.", "quantity"));
  }
  if (!/^[A-Z]{3}$/.test(tx.currency)) {
    issues.push(err("invalid_currency", "Currency must be an ISO-4217 code.", "currency"));
  }
  if (tx.amount?.isNegative()) {
    issues.push(err("negative_amount", "Amount cannot be negative.", "amount"));
  }
  if (tx.pricePerShare?.isNegative()) {
    issues.push(err("negative_price", "Price per share cannot be negative.", "pricePerShare"));
  }

  const movesUnits =
    tx.type !== "SPLIT" &&
    !(tx.type === "ISSUANCE" && (tx.kind === "SAFE" || tx.kind === "CONVERTIBLE_NOTE"));
  if (movesUnits && tx.quantity === 0n && tx.type !== "CONVERSION") {
    issues.push(err("zero_quantity", "Quantity must be greater than zero.", "quantity"));
  }

  if (tx.type !== "SPLIT" && tx.type !== "RETURN_TO_POOL" && !tx.stakeholderId) {
    issues.push(err("missing_stakeholder", "A stakeholder is required.", "stakeholderId"));
  }

  switch (tx.type) {
    case "TRANSFER":
      if (!tx.counterpartyStakeholderId) {
        issues.push(err("missing_counterparty", "Transfers require a receiving stakeholder.", "counterpartyStakeholderId"));
      } else if (tx.counterpartyStakeholderId === tx.stakeholderId) {
        issues.push(err("self_transfer", "Cannot transfer to the same stakeholder.", "counterpartyStakeholderId"));
      }
      break;
    case "SPLIT":
      if (!tx.shareClassId) {
        issues.push(err("missing_share_class", "Splits apply to a share class.", "shareClassId"));
      }
      if (!tx.splitNumerator || !tx.splitDenominator || tx.splitNumerator <= 0n || tx.splitDenominator <= 0n) {
        issues.push(err("invalid_split_ratio", "Split ratio must be positive.", "splitNumerator"));
      }
      break;
    case "RETURN_TO_POOL":
      if (!tx.equityPlanId) {
        issues.push(err("missing_equity_plan", "Returning to pool requires an equity plan.", "equityPlanId"));
      }
      break;
    case "ISSUANCE":
      if (tx.kind === "SHARE" && !tx.shareClassId) {
        issues.push(err("missing_share_class", "Share issuances require a share class.", "shareClassId"));
      }
      if (tx.kind === "OPTION" && !tx.equityPlanId) {
        issues.push(err("missing_equity_plan", "Option grants require an equity plan.", "equityPlanId"));
      }
      if ((tx.kind === "SAFE" || tx.kind === "CONVERTIBLE_NOTE") && !tx.amount?.isPositive()) {
        issues.push(err("missing_principal", "Convertible issuances require a positive amount.", "amount"));
      }
      break;
    default:
      break;
  }

  return issues;
}
