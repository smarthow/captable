import { describe, expect, it } from "vitest";
import { formatLedgerDate, formatMoney, formatQuantity } from "./format";

describe("format", () => {
  it("formats big quantities without precision loss", () => {
    expect(formatQuantity("9007199254740993")).toBe("9,007,199,254,740,993");
    expect(formatQuantity("abc")).toBe("abc");
  });

  it("formats decimal strings with the entry currency", () => {
    expect(formatMoney("0.00001", "USD")).toBe("$0.00001");
    expect(formatMoney("1500", "BRL", "pt-BR")).toBe("R$ 1.500,00");
    expect(formatMoney(null, "USD")).toBe("—");
  });

  it("formats dates in UTC", () => {
    expect(formatLedgerDate(new Date("2026-03-01T00:00:00.000Z"))).toBe(
      "Mar 01, 2026",
    );
    expect(formatLedgerDate(null)).toBe("—");
  });
});
