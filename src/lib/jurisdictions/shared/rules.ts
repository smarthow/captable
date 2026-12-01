/**
 * Pure, framework-free building blocks shared by jurisdiction pack rules.
 *
 * Dates are treated as calendar dates in UTC (time of day is ignored) so that
 * deadlines never shift with the server time zone.
 */

const MS_PER_DAY = 86_400_000;

export type RuleSeverity = "error" | "warning" | "info";

/**
 * Structurally compatible with the engine's `ValidationIssue`, plus optional
 * legal reference and message parameters for translation.
 */
export interface RuleIssue {
  /** Stable code namespaced by pack, e.g. `us-de.authorized_shares_exceeded`. */
  code: string;
  severity: RuleSeverity;
  /** English, human-readable message. UI may translate by `code`. */
  message: string;
  /** Optional entity the issue refers to (grant id, instrument id, ...). */
  subjectId?: string;
  shareClassId?: string;
  /** Legal or regulatory reference backing the rule. */
  reference?: string;
  /** Structured values used to render the message in other locales. */
  params?: Record<string, string>;
}

/** Structurally compatible with the engine's `ComplianceEvent`. */
export interface ComplianceEvent {
  /** Stable event type, e.g. `us-de.83b_election`. */
  code: string;
  title: string;
  dueDate: Date;
  severity: RuleSeverity;
  description?: string;
  /** Pack-defined category, e.g. "tax", "filing", "valuation". */
  kind?: string;
  params?: Record<string, string>;
  /** Related entity ids (grant, round, company…). */
  refs?: string[];
  /** Legal or regulatory reference. */
  reference?: string;
}

/** Days before a deadline at which an event is raised as a warning. */
export const DEADLINE_WARNING_DAYS = 30;

export function deadlineSeverity(dueDate: Date, asOf: Date): RuleSeverity {
  const days = compareDates(dueDate, asOf) / MS_PER_DAY;
  if (days < 0) return "error";
  if (days <= DEADLINE_WARNING_DAYS) return "warning";
  return "info";
}

export function complianceEvent(
  input: Omit<ComplianceEvent, "severity" | "refs"> & {
    relatedId: string;
    asOf: Date;
  },
): ComplianceEvent {
  const { asOf, relatedId, ...rest } = input;
  return {
    ...rest,
    refs: [relatedId],
    dueDate: toUtcDate(input.dueDate),
    severity: deadlineSeverity(input.dueDate, asOf),
  };
}

/** Returns the date at 00:00:00 UTC of the same calendar day. */
export function toUtcDate(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

export function addDays(date: Date, days: number): Date {
  return new Date(toUtcDate(date).getTime() + days * MS_PER_DAY);
}

/** Adds calendar months, clamping to the last day of the target month. */
export function addMonths(date: Date, months: number): Date {
  const d = toUtcDate(date);
  const target = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1),
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target;
}

export function isoDate(date: Date): string {
  return toUtcDate(date).toISOString().slice(0, 10);
}

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Rolls a deadline forward to the next business day when it falls on a
 * weekend or on one of the provided holidays (ISO `YYYY-MM-DD` strings).
 */
export function rollToBusinessDay(
  date: Date,
  holidays: ReadonlySet<string> = new Set(),
): Date {
  let d = toUtcDate(date);
  while (isWeekend(d) || holidays.has(isoDate(d))) {
    d = addDays(d, 1);
  }
  return d;
}

export function compareDates(a: Date, b: Date): number {
  return toUtcDate(a).getTime() - toUtcDate(b).getTime();
}
