import type { ProposedTransaction, RoundDraft, ValidationIssue } from "./types";

const err = (
  code: string,
  message: string,
  field?: string,
): ValidationIssue => ({
  code: `core.${code}`,
  severity: "error",
  message,
  ...(field ? { field } : {}),
});

const DEBIT_TYPES = new Set<ProposedTransaction["type"]>([
  "TRANSFER",
  "CANCELLATION",
  "REPURCHASE",
  "EXERCISE",
  "CONVERSION",
]);

/**
 * Jurisdiction-agnostic structural checks for a proposed ledger entry. Every
 * pack should include these (GENERIC returns exactly these).
 */
export function validateTransactionStructure(
  tx: ProposedTransaction,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const isConvertible = tx.kind === "SAFE" || tx.kind === "CONVERTIBLE_NOTE";

  if (tx.quantity < 0n) {
    issues.push(
      err("negative_quantity", "Quantity cannot be negative.", "quantity"),
    );
  }
  if (!/^[A-Z]{3}$/.test(tx.currency)) {
    issues.push(
      err("invalid_currency", "Currency must be an ISO-4217 code.", "currency"),
    );
  }
  if (tx.amount?.isNegative()) {
    issues.push(err("negative_amount", "Amount cannot be negative.", "amount"));
  }
  if (tx.pricePerShare?.isNegative()) {
    issues.push(
      err(
        "negative_price",
        "Price per share cannot be negative.",
        "pricePerShare",
      ),
    );
  }

  // Units must move, except for splits and whole-instrument convertible events.
  const quantityOptional = tx.type === "SPLIT" || isConvertible;
  if (!quantityOptional && tx.quantity === 0n) {
    issues.push(
      err("zero_quantity", "Quantity must be greater than zero.", "quantity"),
    );
  }

  if (
    (tx.type === "ISSUANCE" || tx.type === "TRANSFER") &&
    !tx.toStakeholderId
  ) {
    issues.push(
      err(
        "missing_to_stakeholder",
        "A receiving stakeholder is required.",
        "toStakeholderId",
      ),
    );
  }
  if (DEBIT_TYPES.has(tx.type) && !tx.fromStakeholderId) {
    issues.push(
      err(
        "missing_from_stakeholder",
        "The stakeholder giving up the securities is required.",
        "fromStakeholderId",
      ),
    );
  }

  switch (tx.type) {
    case "TRANSFER":
      if (tx.fromStakeholderId && tx.fromStakeholderId === tx.toStakeholderId) {
        issues.push(
          err(
            "self_transfer",
            "Cannot transfer to the same stakeholder.",
            "toStakeholderId",
          ),
        );
      }
      break;
    case "SPLIT":
      if (!tx.shareClassId) {
        issues.push(
          err(
            "missing_share_class",
            "Splits apply to a share class.",
            "shareClassId",
          ),
        );
      }
      if (
        !tx.splitNumerator ||
        !tx.splitDenominator ||
        tx.splitNumerator <= 0n ||
        tx.splitDenominator <= 0n
      ) {
        issues.push(
          err(
            "invalid_split_ratio",
            "Split ratio must be positive.",
            "splitNumerator",
          ),
        );
      }
      break;
    case "RETURN_TO_POOL":
      if (!tx.equityPlanId) {
        issues.push(
          err(
            "missing_equity_plan",
            "Returning to pool requires an equity plan.",
            "equityPlanId",
          ),
        );
      }
      break;
    case "CONVERSION":
      if (isConvertible && !tx.safeId && !tx.convertibleNoteId) {
        issues.push(
          err(
            "missing_source_instrument",
            "Conversions must reference the SAFE or note being converted.",
            "safeId",
          ),
        );
      }
      break;
    case "ISSUANCE":
      if ((tx.kind === "SHARE" || tx.kind === "WARRANT") && !tx.shareClassId) {
        issues.push(
          err(
            "missing_share_class",
            "Share issuances require a share class.",
            "shareClassId",
          ),
        );
      }
      if (tx.kind === "OPTION" && !tx.equityPlanId) {
        issues.push(
          err(
            "missing_equity_plan",
            "Option grants require an equity plan.",
            "equityPlanId",
          ),
        );
      }
      if (isConvertible && !tx.amount?.isPositive()) {
        issues.push(
          err(
            "missing_principal",
            "Convertible issuances require a positive amount.",
            "amount",
          ),
        );
      }
      break;
    default:
      break;
  }

  return issues;
}

/** Jurisdiction-agnostic structural checks for a round draft. */
export function validateRoundStructure(round: RoundDraft): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (round.pricePerShare && !round.pricePerShare.isPositive()) {
    issues.push(
      err(
        "invalid_price",
        "Price per share must be positive.",
        "pricePerShare",
      ),
    );
  }
  if (!round.shareClassId && !round.newShareClass) {
    issues.push(
      err(
        "missing_share_class",
        "Pick an existing share class or define a new one.",
        "shareClassId",
      ),
    );
  }
  if (round.newShareClass && !round.newShareClass.name.trim()) {
    issues.push(
      err(
        "missing_share_class_name",
        "The new share class needs a name.",
        "newShareClass",
      ),
    );
  }
  if (
    round.issuances.some((i) => i.quantity < 0n) ||
    (round.poolIncrease ?? 0n) < 0n
  ) {
    issues.push(
      err("negative_quantity", "Quantities cannot be negative.", "issuances"),
    );
  }
  return issues;
}
