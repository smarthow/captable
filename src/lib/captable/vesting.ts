/**
 * Vesting schedules — pure engine extension (no I/O).
 *
 * A schedule vests nothing before the cliff, the cliff's pro-rata share at the
 * cliff, then linearly every `frequencyMonths` until `vestingMonths`. Amounts
 * are whole units (bigint), always rounded down, and the final event vests the
 * remainder so the schedule sums exactly to `quantity`.
 *
 * Public API (used by Transactions, Cap table, Reports and MCP):
 *  - `vestedQuantity(schedule, asOf)`   units vested on `asOf` (inclusive)
 *  - `unvestedQuantity(schedule, asOf)` `quantity - vested`
 *  - `vestingEvents(schedule)`          dated vesting events (cumulative)
 *  - `monthsBetween(start, end)`        whole calendar months elapsed
 */

export interface VestingSchedule {
  /** Units granted/issued under the schedule. */
  quantity: bigint;
  /** Vesting commencement date. `null` = vested immediately. */
  startDate: Date | null;
  /** Total vesting period in months. 0 = vested immediately. */
  vestingMonths: number;
  /** Cliff in months. 0 = no cliff. */
  cliffMonths: number;
  /** Months between vesting events after the cliff. Defaults to 1 (monthly). */
  frequencyMonths?: number;
}

export interface VestingEvent {
  date: Date;
  /** Units vesting on this date. */
  quantity: bigint;
  /** Units vested up to and including this date. */
  cumulative: bigint;
}

const lastDayOfMonth = (date: Date) =>
  new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();

/**
 * Whole calendar months from `start` to `end` (UTC, day-of-month aware).
 * The last day of a shorter month counts as the anniversary of a later day
 * (Jan 31 → Feb 28 is one month). Never negative.
 */
export function monthsBetween(start: Date, end: Date): number {
  let months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    (end.getUTCMonth() - start.getUTCMonth());
  if (
    end.getUTCDate() < start.getUTCDate() &&
    end.getUTCDate() !== lastDayOfMonth(end)
  ) {
    months -= 1;
  }
  return Math.max(0, months);
}

const isImmediate = (s: VestingSchedule) =>
  s.vestingMonths <= 0 || s.startDate === null;

/** Vested months on the schedule after `elapsed` whole months. */
function vestedMonths(s: VestingSchedule, elapsed: number): number {
  if (elapsed < s.cliffMonths) return 0;
  if (elapsed >= s.vestingMonths) return s.vestingMonths;
  const frequency = Math.max(1, Math.floor(s.frequencyMonths ?? 1));
  return Math.max(s.cliffMonths, Math.floor(elapsed / frequency) * frequency);
}

const unitsAt = (s: VestingSchedule, months: number) =>
  (s.quantity * BigInt(months)) / BigInt(s.vestingMonths);

export function vestedQuantity(schedule: VestingSchedule, asOf: Date): bigint {
  if (isImmediate(schedule)) return schedule.quantity;
  const start = schedule.startDate as Date;
  if (asOf < start) return 0n;
  return unitsAt(schedule, vestedMonths(schedule, monthsBetween(start, asOf)));
}

export function unvestedQuantity(
  schedule: VestingSchedule,
  asOf: Date,
): bigint {
  return schedule.quantity - vestedQuantity(schedule, asOf);
}

/** Adds months in UTC, clamping to the last day of the target month. */
function addMonths(date: Date, months: number): Date {
  const target = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1),
  );
  target.setUTCDate(Math.min(date.getUTCDate(), lastDayOfMonth(target)));
  target.setUTCHours(
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  );
  return target;
}

export function vestingEvents(schedule: VestingSchedule): VestingEvent[] {
  if (schedule.quantity <= 0n) return [];
  if (isImmediate(schedule)) {
    return schedule.startDate
      ? [
          {
            date: schedule.startDate,
            quantity: schedule.quantity,
            cumulative: schedule.quantity,
          },
        ]
      : [];
  }

  const start = schedule.startDate as Date;
  const events: VestingEvent[] = [];
  let previous = 0n;
  let lastMonths = 0;
  for (let m = 1; m <= schedule.vestingMonths; m++) {
    const months = vestedMonths(schedule, m);
    if (months === lastMonths) continue;
    lastMonths = months;
    const cumulative = unitsAt(schedule, months);
    if (cumulative > previous) {
      events.push({
        date: addMonths(start, m),
        quantity: cumulative - previous,
        cumulative,
      });
      previous = cumulative;
    }
  }
  return events;
}
