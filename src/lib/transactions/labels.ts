import type { TransactionFlow, TransactionType } from "./types";

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  ISSUANCE: "Issuance",
  TRANSFER: "Transfer",
  CANCELLATION: "Cancellation",
  REPURCHASE: "Repurchase",
  EXERCISE: "Exercise",
  CONVERSION: "Conversion",
  SPLIT: "Split",
  RETURN_TO_POOL: "Return to pool",
};

export type BadgeTone = "green" | "blue" | "red" | "amber" | "violet" | "gray";

export const TRANSACTION_TYPE_TONES: Record<TransactionType, BadgeTone> = {
  ISSUANCE: "green",
  TRANSFER: "blue",
  CANCELLATION: "red",
  REPURCHASE: "amber",
  EXERCISE: "violet",
  CONVERSION: "violet",
  SPLIT: "gray",
  RETURN_TO_POOL: "gray",
};

export const TRANSACTION_FLOW_LABELS: Record<TransactionFlow, string> = {
  transfer: "Secondary transfer",
  cancellation: "Cancellation",
  repurchase: "Repurchase unvested shares",
  exercise: "Option exercise",
};

export const TRANSACTION_FLOW_DESCRIPTIONS: Record<TransactionFlow, string> = {
  transfer:
    "Move vested shares from one stakeholder to another. A new certificate is issued to the transferee.",
  cancellation:
    "Cancel shares or options. The entry is permanent; use a reversal to correct it.",
  repurchase:
    "Company buys back unvested shares, typically after a service termination.",
  exercise:
    "Convert vested options into shares of a class. A new certificate is issued.",
};

/** Label for a ledger row, marking reversals explicitly. */
export function describeEntry(entry: {
  type: TransactionType;
  reversalOfId: string | null;
}) {
  const label = TRANSACTION_TYPE_LABELS[entry.type];
  return entry.reversalOfId ? `Reversal of ${label.toLowerCase()}` : label;
}
