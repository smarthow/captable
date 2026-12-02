import {
  type ConvertibleNoteStatus,
  type MaturityAlert,
  allowedTransitions,
  isOutstanding,
  isTerminal,
  maturityAlert,
} from "@/lib/captable/convertible-note";
import {
  type Decimal,
  type DecimalLike,
  toDecimal,
} from "@/lib/captable/decimal";
import {
  type InterestAccrual,
  type InterestMethod,
  accruedInterest,
} from "@/lib/captable/interest";
import { fractionToPercent } from "./rates";

type DecimalValue = DecimalLike;

/** Minimal shape of a ConvertibleNote row needed for serialization. */
export interface ConvertibleNoteRow {
  id: string;
  publicId: string;
  status: ConvertibleNoteStatus;
  type: string;
  instrumentTemplateCode: string | null;
  capital: DecimalValue;
  currency: string;
  conversionCap: DecimalValue | null;
  /** Fraction (0.2 = 20%). */
  discountRate: DecimalValue | null;
  mfn: boolean | null;
  additionalTerms: string | null;
  /** Annual rate as a fraction (0.08 = 8%). */
  interestRate: DecimalValue | null;
  interestMethod: InterestMethod | null;
  interestAccrual: InterestAccrual | null;
  interestPaymentSchedule: string | null;
  issueDate: Date;
  boardApprovalDate: Date;
  maturityDate: Date | null;
  settledAt: Date | null;
  stakeholder: { id: string; name: string };
}

export type SerializedConvertibleNote<TRow extends ConvertibleNoteRow> = Omit<
  TRow,
  "capital" | "conversionCap" | "discountRate" | "interestRate"
> & {
  capital: string;
  conversionCap: string | null;
  /** Discount as a percentage string, e.g. "20". */
  discountRatePct: string | null;
  /** Annual interest rate as a percentage string, e.g. "8". */
  interestRatePct: string | null;
  /** Engine-computed accrued interest as of `asOf`, 2 decimal places. */
  accruedInterest: string;
  /** Principal + accrued interest, 2 decimal places. */
  outstandingAmount: string;
  maturityAlert: MaturityAlert | null;
  allowedTransitions: ConvertibleNoteStatus[];
  editable: boolean;
};

const str = (v: DecimalValue | null): string | null =>
  v === null ? null : v.toString();

/**
 * Converts a note row into a client-safe DTO: Decimals become strings and
 * engine-derived figures (accrued interest, maturity alert, lifecycle) are
 * attached so the UI never has to compute money.
 */
export function serializeConvertibleNote<TRow extends ConvertibleNoteRow>(
  row: TRow,
  asOf: Date,
): SerializedConvertibleNote<TRow> {
  const interest = accruedInterest({
    principal: row.capital.toString(),
    annualRate: row.interestRate?.toString() ?? null,
    method: row.interestMethod,
    accrual: row.interestAccrual,
    startDate: row.issueDate,
    asOf,
    endDate: row.settledAt,
  });

  const { capital, conversionCap, discountRate, interestRate, ...rest } = row;
  // TS cannot prove a spread of a generic row matches `Omit<TRow, …>`; the
  // omitted keys are exactly the ones destructured above.
  return {
    ...(rest as Omit<
      TRow,
      "capital" | "conversionCap" | "discountRate" | "interestRate"
    >),
    capital: capital.toString(),
    conversionCap: str(conversionCap),
    discountRatePct: fractionToPercent(discountRate),
    interestRatePct: fractionToPercent(interestRate),
    accruedInterest: interest.interest.toFixed(2),
    outstandingAmount: interest.total.toFixed(2),
    maturityAlert: maturityAlert({
      maturityDate: row.maturityDate,
      status: row.status,
      asOf,
    }),
    allowedTransitions: [...allowedTransitions(row.status)],
    editable: !isTerminal(row.status),
  };
}

export interface ConvertibleNotesCurrencyTotals {
  currency: string;
  count: number;
  principal: string;
  accruedInterest: string;
  outstandingAmount: string;
}

export interface ConvertibleNotesSummary {
  /** Totals of outstanding notes, one entry per currency (never mixed). */
  totals: ConvertibleNotesCurrencyTotals[];
  alerts: { overdue: number; due30: number; due60: number };
}

/** Aggregates serialized notes. Only outstanding notes count toward totals. */
export function summarizeConvertibleNotes(
  notes: SerializedConvertibleNote<ConvertibleNoteRow>[],
): ConvertibleNotesSummary {
  const byCurrency = new Map<
    string,
    { count: number; principal: Decimal; interest: Decimal }
  >();
  const alerts = { overdue: 0, due30: 0, due60: 0 };

  for (const note of notes) {
    if (note.maturityAlert?.level === "OVERDUE") alerts.overdue += 1;
    if (note.maturityAlert?.level === "DUE_30") alerts.due30 += 1;
    if (note.maturityAlert?.level === "DUE_60") alerts.due60 += 1;
    if (!isOutstanding(note.status)) continue;

    const acc = byCurrency.get(note.currency) ?? {
      count: 0,
      principal: toDecimal(0),
      interest: toDecimal(0),
    };
    acc.count += 1;
    acc.principal = acc.principal.plus(note.capital);
    acc.interest = acc.interest.plus(note.accruedInterest);
    byCurrency.set(note.currency, acc);
  }

  const totals = [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, acc]) => ({
      currency,
      count: acc.count,
      principal: acc.principal.toFixed(2),
      accruedInterest: acc.interest.toFixed(2),
      outstandingAmount: acc.principal.plus(acc.interest).toFixed(2),
    }));

  return { totals, alerts };
}
