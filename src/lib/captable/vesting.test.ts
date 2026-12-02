import { describe, expect, it } from "vitest";
import {
  monthsBetween,
  unvestedQuantity,
  vestedQuantity,
  vestingEvents,
} from "./vesting";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const standard = {
  quantity: 48_000n,
  startDate: d("2026-01-15"),
  vestingMonths: 48,
  cliffMonths: 12,
};

describe("monthsBetween", () => {
  it("counts whole months, aware of day of month", () => {
    expect(monthsBetween(d("2026-01-15"), d("2027-01-14"))).toBe(11);
    expect(monthsBetween(d("2026-01-15"), d("2027-01-15"))).toBe(12);
    expect(monthsBetween(d("2026-03-01"), d("2026-01-01"))).toBe(0);
    expect(monthsBetween(d("2026-01-31"), d("2026-02-27"))).toBe(0);
    expect(monthsBetween(d("2026-01-31"), d("2026-02-28"))).toBe(1);
  });
});

describe("vestedQuantity", () => {
  it("vests nothing before the cliff and the cliff amount at the cliff", () => {
    expect(vestedQuantity(standard, d("2027-01-14"))).toBe(0n);
    expect(vestedQuantity(standard, d("2027-01-15"))).toBe(12_000n);
    expect(unvestedQuantity(standard, d("2027-01-15"))).toBe(36_000n);
  });

  it("vests monthly after the cliff and fully at the end", () => {
    expect(vestedQuantity(standard, d("2027-02-15"))).toBe(13_000n);
    expect(vestedQuantity(standard, d("2030-01-15"))).toBe(48_000n);
    expect(vestedQuantity(standard, d("2035-01-01"))).toBe(48_000n);
  });

  it("respects the vesting frequency", () => {
    const quarterly = { ...standard, frequencyMonths: 3 };
    expect(vestedQuantity(quarterly, d("2027-03-15"))).toBe(12_000n);
    expect(vestedQuantity(quarterly, d("2027-04-15"))).toBe(15_000n);
  });

  it("treats missing schedules as vested and rounds down", () => {
    expect(
      vestedQuantity({ ...standard, vestingMonths: 0 }, d("2026-01-01")),
    ).toBe(48_000n);
    expect(
      vestedQuantity({ ...standard, startDate: null }, d("2026-01-01")),
    ).toBe(48_000n);
    expect(
      vestedQuantity(
        { ...standard, quantity: 100n, cliffMonths: 0, vestingMonths: 3 },
        d("2026-02-15"),
      ),
    ).toBe(33n);
    expect(vestedQuantity(standard, d("2025-12-01"))).toBe(0n);
  });
});

describe("vestingEvents", () => {
  it("emits a cliff event then monthly events summing exactly to quantity", () => {
    const events = vestingEvents({ ...standard, quantity: 1_000n });
    expect(events).toHaveLength(37);
    expect(events[0]).toEqual({
      date: d("2027-01-15"),
      quantity: 250n,
      cumulative: 250n,
    });
    expect(events.at(-1)?.date).toEqual(d("2030-01-15"));
    expect(events.at(-1)?.cumulative).toBe(1_000n);
    expect(events.reduce((sum, e) => sum + e.quantity, 0n)).toBe(1_000n);
  });

  it("agrees with vestedQuantity on every event date", () => {
    const schedule = { ...standard, quantity: 7n, frequencyMonths: 3 };
    for (const event of vestingEvents(schedule)) {
      expect(vestedQuantity(schedule, event.date)).toBe(event.cumulative);
    }
  });

  it("clamps month ends and handles immediate vesting", () => {
    const endOfMonth = {
      quantity: 2n,
      startDate: d("2026-01-31"),
      vestingMonths: 2,
      cliffMonths: 0,
    };
    expect(vestingEvents(endOfMonth).map((e) => e.date)).toEqual([
      d("2026-02-28"),
      d("2026-03-31"),
    ]);
    expect(vestedQuantity(endOfMonth, d("2026-02-28"))).toBe(1n);
    expect(vestingEvents({ ...standard, vestingMonths: 0 })).toEqual([
      { date: standard.startDate, quantity: 48_000n, cumulative: 48_000n },
    ]);
    expect(vestingEvents({ ...standard, quantity: 0n })).toEqual([]);
  });
});
