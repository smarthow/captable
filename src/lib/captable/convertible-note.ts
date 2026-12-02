/**
 * Convertible note maturity alerts and lifecycle rules.
 *
 * Pure functions only (no I/O). Dates are compared as UTC calendar days.
 */
import { daysBetween } from "./interest";

/* -------------------------------------------------------------------------- */
/*                                 Maturity                                   */
/* -------------------------------------------------------------------------- */

export type MaturityAlertLevel = "OVERDUE" | "DUE_30" | "DUE_60";

export interface MaturityAlert {
  level: MaturityAlertLevel;
  /** Days until maturity; negative when overdue. */
  daysToMaturity: number;
}

/**
 * Returns the maturity alert for an outstanding note: OVERDUE after maturity,
 * DUE_30 within 30 days, DUE_60 within 60 days; otherwise null (also when the
 * note has no maturity date or is no longer outstanding).
 */
export function maturityAlert(params: {
  maturityDate: Date | null | undefined;
  status: ConvertibleNoteStatus;
  asOf: Date;
}): MaturityAlert | null {
  const { maturityDate, status, asOf } = params;
  if (!maturityDate || !isOutstanding(status)) return null;
  const daysToMaturity = daysBetween(asOf, maturityDate);
  if (daysToMaturity < 0) return { level: "OVERDUE", daysToMaturity };
  if (daysToMaturity <= 30) return { level: "DUE_30", daysToMaturity };
  if (daysToMaturity <= 60) return { level: "DUE_60", daysToMaturity };
  return null;
}

/* -------------------------------------------------------------------------- */
/*                                Lifecycle                                   */
/* -------------------------------------------------------------------------- */

export const CONVERTIBLE_NOTE_STATUSES = [
  "DRAFT",
  "PENDING",
  "ACTIVE",
  "EXPIRED",
  "CONVERTED",
  "REPAID",
  "CANCELLED",
] as const;
export type ConvertibleNoteStatus = (typeof CONVERTIBLE_NOTE_STATUSES)[number];

const TRANSITIONS: Record<
  ConvertibleNoteStatus,
  readonly ConvertibleNoteStatus[]
> = {
  DRAFT: ["PENDING", "ACTIVE", "CANCELLED"],
  PENDING: ["ACTIVE", "CANCELLED"],
  ACTIVE: ["EXPIRED", "CONVERTED", "REPAID", "CANCELLED"],
  // A matured note may still be converted, repaid or extended (back to ACTIVE).
  EXPIRED: ["ACTIVE", "CONVERTED", "REPAID", "CANCELLED"],
  CONVERTED: [],
  REPAID: [],
  CANCELLED: [],
};

export function allowedTransitions(
  from: ConvertibleNoteStatus,
): readonly ConvertibleNoteStatus[] {
  return TRANSITIONS[from];
}

export function canTransition(
  from: ConvertibleNoteStatus,
  to: ConvertibleNoteStatus,
): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Terminal notes are immutable: corrections go through the ledger. */
export function isTerminal(status: ConvertibleNoteStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

/** Notes that still represent an outstanding obligation of the company. */
export function isOutstanding(status: ConvertibleNoteStatus): boolean {
  return status === "ACTIVE" || status === "PENDING" || status === "EXPIRED";
}

/** Notes that count toward fully-diluted as-converted figures. */
export function isConvertible(status: ConvertibleNoteStatus): boolean {
  return status === "ACTIVE" || status === "EXPIRED";
}
