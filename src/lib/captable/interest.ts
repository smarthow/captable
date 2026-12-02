/**
 * Accrued interest on convertible debt (notes, mútuos, KISS with interest).
 *
 * Pure functions only (no I/O). Money is Decimal, never Float. Rates are
 * fractions (8% = 0.08), matching the rest of the engine. Day count is
 * ACT/365 on UTC calendar days.
 */
import { Decimal, type DecimalLike } from "./decimal";

/** High-precision Decimal used for all intermediate math in this module. */
const D = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_UP });

const MS_PER_DAY = 86_400_000;
const DAYS_PER_YEAR = 365;

export type InterestMethod = "SIMPLE" | "COMPOUND";
export type InterestAccrual =
  | "DAILY"
  | "MONTHLY"
  | "SEMI_ANNUALLY"
  | "ANNUALLY"
  | "YEARLY"
  | "CONTINUOUSLY";

export interface AccruedInterestInput {
  principal: DecimalLike;
  /** Annual nominal rate as a fraction, e.g. 0.08 for 8%. */
  annualRate: DecimalLike | null | undefined;
  method: InterestMethod | null | undefined;
  /** Compounding frequency; ignored for SIMPLE. Defaults to ANNUALLY. */
  accrual?: InterestAccrual | null;
  /** Date interest starts accruing (issue date). */
  startDate: Date;
  /** Valuation date. */
  asOf: Date;
  /** Interest stops accruing here (conversion / repayment), if set. */
  endDate?: Date | null;
}

export interface AccruedInterestResult {
  /** Accrued interest, unrounded. */
  interest: Decimal;
  /** principal + interest, unrounded. */
  total: Decimal;
  /** Number of calendar days that accrued interest. */
  days: number;
}

/** Midnight UTC of the given instant's UTC calendar date. */
export function utcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Whole calendar days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((utcDay(to) - utcDay(from)) / MS_PER_DAY);
}

/** Adds calendar months in UTC, clamping to the last day of the month. */
export function addMonthsUtc(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const target = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return target;
}

const MONTHS_PER_PERIOD: Partial<Record<InterestAccrual, number>> = {
  MONTHLY: 1,
  SEMI_ANNUALLY: 6,
  ANNUALLY: 12,
  YEARLY: 12,
};

/**
 * Accrued interest on a convertible note from `startDate` up to
 * `min(asOf, endDate)`.
 *
 * - SIMPLE: `P · r · days/365`.
 * - COMPOUND DAILY: `P · ((1 + r/365)^days − 1)`.
 * - COMPOUND MONTHLY / SEMI_ANNUALLY / ANNUALLY: compounds on each completed
 *   calendar period since `startDate`; the stub since the last completed
 *   period accrues simple interest (ACT/365) on the compounded balance.
 * - COMPOUND CONTINUOUSLY: `P · (e^(r · days/365) − 1)`.
 *
 * Missing rate or method yields zero interest.
 */
export function accruedInterest(
  input: AccruedInterestInput,
): AccruedInterestResult {
  const principal = new D(input.principal.toString());
  const stop =
    input.endDate && input.endDate.getTime() < input.asOf.getTime()
      ? input.endDate
      : input.asOf;
  const days = Math.max(0, daysBetween(input.startDate, stop));

  if (
    input.annualRate === null ||
    input.annualRate === undefined ||
    !input.method ||
    days === 0
  ) {
    return { interest: new D(0), total: principal, days };
  }

  const rate = new D(input.annualRate.toString());
  if (rate.isZero()) {
    return { interest: new D(0), total: principal, days };
  }
  const years = new D(days).div(DAYS_PER_YEAR);

  let total: Decimal;
  if (input.method === "SIMPLE") {
    total = principal.mul(rate.mul(years).plus(1));
  } else {
    const accrual = input.accrual ?? "ANNUALLY";
    if (accrual === "CONTINUOUSLY") {
      total = principal.mul(D.exp(rate.mul(years)));
    } else if (accrual === "DAILY") {
      total = principal.mul(rate.div(DAYS_PER_YEAR).plus(1).pow(days));
    } else {
      const monthsPerPeriod = MONTHS_PER_PERIOD[accrual] ?? 12;
      const periodsPerYear = 12 / monthsPerPeriod;
      let periods = 0;
      while (
        utcDay(
          addMonthsUtc(input.startDate, (periods + 1) * monthsPerPeriod),
        ) <= utcDay(stop)
      ) {
        periods += 1;
      }
      const lastPeriodEnd = addMonthsUtc(
        input.startDate,
        periods * monthsPerPeriod,
      );
      const stubYears = new D(daysBetween(lastPeriodEnd, stop)).div(
        DAYS_PER_YEAR,
      );
      total = principal
        .mul(rate.div(periodsPerYear).plus(1).pow(periods))
        .mul(rate.mul(stubYears).plus(1));
    }
  }

  return { interest: total.minus(principal), total, days };
}
