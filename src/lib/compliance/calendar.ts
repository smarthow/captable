/**
 * Compliance calendar view model: turns the jurisdiction pack's compliance
 * events into translated, grouped rows for the Overview card. Pure: no I/O.
 */
import { type Translate, translateCode } from "@/lib/i18n";
import type { ComplianceEvent } from "@/lib/jurisdictions";

const DAY_MS = 86_400_000;
/** Deadlines within this many days are flagged as due soon. */
export const DUE_SOON_DAYS = 30;

export type CalendarStatus = "overdue" | "due-soon" | "upcoming";

export interface CalendarRow {
  key: string;
  code: string;
  label: string;
  description?: string;
  reference?: string;
  /** ISO calendar date (UTC). */
  dueDate: string;
  /** Whole days from `asOf` to the due date (negative when overdue). */
  daysUntil: number;
  status: CalendarStatus;
}

export interface ComplianceCalendar {
  overdue: CalendarRow[];
  upcoming: CalendarRow[];
  /** Rows not shown because of `limit`. */
  hiddenCount: number;
}

const utcDay = (d: Date) =>
  Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

export function buildComplianceCalendar(
  events: readonly ComplianceEvent[],
  asOf: Date,
  t: Translate,
  opts: { horizonDays?: number; limit?: number } = {},
): ComplianceCalendar {
  const horizonDays = opts.horizonDays ?? 365;
  const limit = opts.limit ?? 8;

  const rows = events
    .map((e): CalendarRow => {
      const daysUntil = Math.round((utcDay(e.dueDate) - utcDay(asOf)) / DAY_MS);
      return {
        key: [e.code, ...(e.refs ?? []), e.dueDate.toISOString()].join("|"),
        code: e.code,
        label: translateCode(t, e.code, e.title, e.params),
        ...(e.description ? { description: e.description } : {}),
        ...(e.reference ? { reference: e.reference } : {}),
        dueDate: e.dueDate.toISOString().slice(0, 10),
        daysUntil,
        status:
          daysUntil < 0
            ? "overdue"
            : daysUntil <= DUE_SOON_DAYS
              ? "due-soon"
              : "upcoming",
      };
    })
    .filter((r) => r.daysUntil <= horizonDays)
    .sort(
      (a, b) => a.daysUntil - b.daysUntil || a.label.localeCompare(b.label),
    );

  // Overdue rows are always shown; upcoming ones fill the remaining slots.
  const overdue = rows.filter((r) => r.status === "overdue");
  const future = rows.filter((r) => r.status !== "overdue");
  const slots = Math.max(limit - overdue.length, 0);
  return {
    overdue,
    upcoming: future.slice(0, slots),
    hiddenCount: Math.max(future.length - slots, 0),
  };
}

/** Human text for the distance to the deadline. */
export function dueText(t: Translate, daysUntil: number): string {
  if (daysUntil === 0) return t("compliance.dueToday");
  return daysUntil < 0
    ? t("compliance.daysOverdue", { days: -daysUntil })
    : t("compliance.daysLeft", { days: daysUntil });
}
