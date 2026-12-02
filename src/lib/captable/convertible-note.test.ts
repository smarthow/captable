import { describe, expect, it } from "vitest";
import {
  type ConvertibleNoteStatus,
  allowedTransitions,
  canTransition,
  isOutstanding,
  isTerminal,
  maturityAlert,
} from "./convertible-note";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("maturityAlert", () => {
  const maturityDate = d("2026-03-01");
  const at = (iso: string, status: ConvertibleNoteStatus = "ACTIVE") =>
    maturityAlert({ maturityDate, status, asOf: d(iso) });

  it("starts alerting exactly 60 days before maturity", () => {
    expect(at("2025-12-31")).toEqual({ level: "DUE_60", daysToMaturity: 60 });
    expect(at("2025-12-30")).toBeNull(); // 61 days
  });

  it("flags DUE_60, DUE_30 and OVERDUE", () => {
    expect(at("2026-01-01")).toEqual({ level: "DUE_60", daysToMaturity: 59 });
    expect(at("2026-01-30")).toEqual({ level: "DUE_30", daysToMaturity: 30 });
    expect(at("2026-03-01")).toEqual({ level: "DUE_30", daysToMaturity: 0 });
    expect(at("2026-03-05")).toEqual({ level: "OVERDUE", daysToMaturity: -4 });
  });

  it("ignores notes that are not outstanding or have no maturity", () => {
    expect(at("2026-02-20", "CONVERTED")).toBeNull();
    expect(at("2026-02-20", "REPAID")).toBeNull();
    expect(at("2026-02-20", "DRAFT")).toBeNull();
    expect(
      maturityAlert({
        maturityDate: null,
        status: "ACTIVE",
        asOf: d("2026-02-20"),
      }),
    ).toBeNull();
  });
});

describe("lifecycle", () => {
  it("allows the normal path and blocks leaving terminal states", () => {
    expect(canTransition("DRAFT", "ACTIVE")).toBe(true);
    expect(canTransition("ACTIVE", "CONVERTED")).toBe(true);
    expect(canTransition("EXPIRED", "ACTIVE")).toBe(true);
    expect(canTransition("CONVERTED", "ACTIVE")).toBe(false);
    expect(canTransition("DRAFT", "CONVERTED")).toBe(false);
    expect(allowedTransitions("REPAID")).toEqual([]);
  });

  it("classifies terminal and outstanding states", () => {
    expect(isTerminal("CANCELLED")).toBe(true);
    expect(isTerminal("ACTIVE")).toBe(false);
    expect(isOutstanding("EXPIRED")).toBe(true);
    expect(isOutstanding("DRAFT")).toBe(false);
  });
});
