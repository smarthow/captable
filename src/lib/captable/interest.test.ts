import { describe, expect, it } from "vitest";
import { accruedInterest, addMonthsUtc, daysBetween } from "./interest";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const base = {
  principal: "100000",
  annualRate: "0.08",
  startDate: d("2025-01-01"),
};

describe("daysBetween / addMonthsUtc", () => {
  it("counts calendar days in UTC regardless of time of day", () => {
    expect(daysBetween(d("2025-01-01"), new Date("2025-01-02T23:59:00Z"))).toBe(
      1,
    );
    expect(daysBetween(d("2025-03-01"), d("2025-02-01"))).toBe(-28);
  });

  it("clamps to month end", () => {
    expect(addMonthsUtc(d("2025-01-31"), 1).toISOString()).toBe(
      "2025-02-28T00:00:00.000Z",
    );
    expect(addMonthsUtc(d("2024-01-31"), 1).toISOString()).toBe(
      "2024-02-29T00:00:00.000Z",
    );
  });
});

describe("accruedInterest", () => {
  it("SIMPLE: P·r·days/365", () => {
    const r = accruedInterest({
      ...base,
      method: "SIMPLE",
      asOf: d("2026-01-01"),
    });
    expect(r.days).toBe(365);
    expect(r.interest.toFixed(2)).toBe("8000.00");
    expect(r.total.toFixed(2)).toBe("108000.00");
  });

  it("SIMPLE: partial year is pro-rated ACT/365", () => {
    const r = accruedInterest({
      ...base,
      method: "SIMPLE",
      asOf: d("2025-04-11"), // 100 days
    });
    expect(r.days).toBe(100);
    expect(r.interest.toFixed(6)).toBe("2191.780822");
  });

  it("COMPOUND ANNUALLY over two full years", () => {
    const r = accruedInterest({
      ...base,
      method: "COMPOUND",
      accrual: "ANNUALLY",
      asOf: d("2027-01-01"),
    });
    expect(r.interest.toFixed(2)).toBe("16640.00");
  });

  it("YEARLY behaves like ANNUALLY", () => {
    const a = accruedInterest({
      ...base,
      method: "COMPOUND",
      accrual: "YEARLY",
      asOf: d("2027-06-15"),
    });
    const b = accruedInterest({
      ...base,
      method: "COMPOUND",
      accrual: "ANNUALLY",
      asOf: d("2027-06-15"),
    });
    expect(a.interest.equals(b.interest)).toBe(true);
  });

  it("COMPOUND MONTHLY over 12 months", () => {
    const r = accruedInterest({
      ...base,
      method: "COMPOUND",
      accrual: "MONTHLY",
      asOf: d("2026-01-01"),
    });
    // 100000 · ((1 + 0.08/12)^12 − 1)
    expect(r.interest.toFixed(4)).toBe("8299.9507");
  });

  it("COMPOUND SEMI_ANNUALLY with a stub period", () => {
    const r = accruedInterest({
      ...base,
      method: "COMPOUND",
      accrual: "SEMI_ANNUALLY",
      asOf: d("2025-08-10"), // 1 period (to 2025-07-01) + 40 days
    });
    // 100000 · 1.04 · (1 + 0.08·40/365) − 100000
    expect(r.interest.toFixed(6)).toBe("4911.780822");
  });

  it("COMPOUND DAILY over 365 days", () => {
    const r = accruedInterest({
      ...base,
      method: "COMPOUND",
      accrual: "DAILY",
      asOf: d("2026-01-01"),
    });
    expect(r.interest.toFixed(4)).toBe("8327.7572");
  });

  it("COMPOUND CONTINUOUSLY over 365 days", () => {
    const r = accruedInterest({
      ...base,
      method: "COMPOUND",
      accrual: "CONTINUOUSLY",
      asOf: d("2026-01-01"),
    });
    // 100000 · (e^0.08 − 1)
    expect(r.interest.toFixed(4)).toBe("8328.7068");
  });

  it("stops accruing at endDate (conversion / repayment)", () => {
    const r = accruedInterest({
      ...base,
      method: "SIMPLE",
      asOf: d("2030-01-01"),
      endDate: d("2026-01-01"),
    });
    expect(r.interest.toFixed(2)).toBe("8000.00");
  });

  it("returns zero without a rate, without a method, or before start", () => {
    expect(
      accruedInterest({
        ...base,
        annualRate: null,
        method: "SIMPLE",
        asOf: d("2026-01-01"),
      }).interest.isZero(),
    ).toBe(true);
    expect(
      accruedInterest({
        ...base,
        method: null,
        asOf: d("2026-01-01"),
      }).interest.isZero(),
    ).toBe(true);
    const early = accruedInterest({
      ...base,
      method: "SIMPLE",
      asOf: d("2024-06-01"),
    });
    expect(early.days).toBe(0);
    expect(early.interest.isZero()).toBe(true);
  });

  it("keeps precision on large principals (no float drift)", () => {
    const r = accruedInterest({
      principal: "123456789012345.67",
      annualRate: "0.0725",
      method: "SIMPLE",
      startDate: d("2025-01-01"),
      asOf: d("2026-01-01"),
    });
    expect(r.interest.toFixed(4)).toBe("8950617203395.0611");
  });
});
