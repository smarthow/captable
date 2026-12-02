/**
 * Compliance calendar view model: turns the jurisdiction pack's compliance
 * events into translated, grouped rows for the Overview card. Pure: no I/O.
 */
import { type Translate, translateCode } from "@/lib/i18n";
import type { ComplianceEvent } from "@/lib/jurisdictions";
import { formatMoney } from "@/lib/overview/format";

const DAY_MS = 86_400_000;
/** Deadlines within this many days are flagged as due soon. */
export const DUE_SOON_DAYS = 30;

/**
 * Time zone in which a jurisdiction's deadlines fall due. Used for "today"
 * and the day distance (a deadline is due on a calendar day there).
 */
const JURISDICTION_TIME_ZONES: Record<string, string> = {
  "US-DE": "America/New_York",
  BR: "America/Sao_Paulo",
};

export const timeZoneForJurisdiction = (
  code: string | null | undefined,
): string => (code && JURISDICTION_TIME_ZONES[code]) || "UTC";

/** Calendar date (YYYY-MM-DD) of `instant` in `timeZone`. */
export function calendarDateIn(instant: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

export type CalendarStatus = "overdue" | "due-soon" | "upcoming";

export interface CalendarRow {
  key: string;
  code: string;
  label: string;
  description?: string;
  reference?: string;
  /** ISO calendar date of the deadline. */
  dueDate: string;
  /** Whole days from today (in the jurisdiction's time zone); <0 overdue. */
  daysUntil: number;
  status: CalendarStatus;
}

export interface ComplianceCalendar {
  overdue: CalendarRow[];
  upcoming: CalendarRow[];
  /** Rows not shown because of the limits (overdue and upcoming). */
  hiddenCount: number;
}

export interface CalendarOptions {
  /** BCP 47 locale for amounts and dates inside labels. */
  locale?: string;
  /** IANA time zone for "today"; defaults to UTC. */
  timeZone?: string;
  horizonDays?: number;
  /** Max overdue rows shown. */
  overdueLimit?: number;
  /** Max upcoming rows shown. */
  upcomingLimit?: number;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Formats raw pack params (amount + currency, ISO dates) for the locale. */
export function formatParams(
  params: Record<string, string> | undefined,
  locale: string,
): Record<string, string> | undefined {
  if (!params) return params;
  const out = { ...params };
  if (out.amount && out.currency) {
    out.amount = formatMoney(out.amount, out.currency, locale);
  }
  for (const [k, v] of Object.entries(out)) {
    if (ISO_DATE.test(v)) {
      out[k] = new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(`${v}T00:00:00Z`));
    }
  }
  return out;
}

export function buildComplianceCalendar(
  events: readonly ComplianceEvent[],
  asOf: Date,
  t: Translate,
  opts: CalendarOptions = {},
): ComplianceCalendar {
  const locale = opts.locale ?? "en-US";
  const horizonDays = opts.horizonDays ?? 365;
  const overdueLimit = opts.overdueLimit ?? 5;
  const upcomingLimit = opts.upcomingLimit ?? 8;
  const today = Date.parse(
    `${calendarDateIn(asOf, opts.timeZone ?? "UTC")}T00:00:00Z`,
  );

  const rows = events
    .map((e): CalendarRow => {
      // Pack deadlines are calendar dates (stored at 00:00 UTC).
      const dueDate = e.dueDate.toISOString().slice(0, 10);
      const daysUntil = Math.round(
        (Date.parse(`${dueDate}T00:00:00Z`) - today) / DAY_MS,
      );
      return {
        key: [e.code, ...(e.refs ?? []), dueDate].join("|"),
        code: e.code,
        label: translateCode(
          t,
          e.code,
          e.title,
          formatParams(e.params, locale),
        ),
        ...(e.description ? { description: e.description } : {}),
        ...(e.reference ? { reference: e.reference } : {}),
        dueDate,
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

  const overdue = rows.filter((r) => r.status === "overdue");
  const future = rows.filter((r) => r.status !== "overdue");
  return {
    overdue: overdue.slice(0, overdueLimit),
    upcoming: future.slice(0, upcomingLimit),
    hiddenCount:
      Math.max(overdue.length - overdueLimit, 0) +
      Math.max(future.length - upcomingLimit, 0),
  };
}

/** Human text for the distance to the deadline (singular/plural). */
export function dueText(t: Translate, daysUntil: number): string {
  if (daysUntil === 0) return t("compliance.dueToday");
  if (daysUntil === 1) return t("compliance.daysLeft.one");
  if (daysUntil === -1) return t("compliance.daysOverdue.one");
  return daysUntil < 0
    ? t("compliance.daysOverdue", { days: -daysUntil })
    : t("compliance.daysLeft", { days: daysUntil });
}
