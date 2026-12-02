import { describe, expect, it } from "vitest";
import {
  formatFraction,
  formatMoney,
  formatPercent,
  formatRaisedBreakdown,
  formatShares,
} from "./format";

describe("overview formatting", () => {
  it("formats money exactly in the company currency and locale", () => {
    expect(formatMoney("1234567.5", "USD", "en-US")).toBe("$1,234,567.50");
    expect(formatMoney("1234567.5", "BRL", "pt-BR")).toMatch(
      /^R\$\s1\.234\.567,50$/,
    );
    expect(formatMoney("-0.005", "USD", "en-US")).toBe("-$0.01");
  });

  it("does not lose precision beyond 2^53", () => {
    expect(formatMoney("12345678901234567.89", "USD", "en-US")).toBe(
      "$12,345,678,901,234,567.89",
    );
  });

  it("respects zero-decimal currencies", () => {
    expect(formatMoney("1500.6", "JPY", "en-US")).toBe("¥1,501");
  });

  it("groups share counts", () => {
    expect(formatShares("10000000", "en-US")).toBe("10,000,000");
    expect(formatShares("10000000", "pt-BR")).toBe("10.000.000");
  });

  it("formats percentages and fractions", () => {
    expect(formatPercent("12.5", "en-US")).toBe("12.50%");
    expect(formatPercent("12.5", "pt-BR")).toBe("12,50%");
    expect(formatFraction("0.25", "en-US")).toBe("25.00%");
  });

  it("describes the raised breakdown, listing other currencies apart", () => {
    const usd = (amount: string) => ({ amount, currency: "USD" });
    expect(
      formatRaisedBreakdown(
        {
          equity: usd("1000000"),
          convertibles: usd("200000"),
          otherCurrencies: [],
        },
        "en-US",
      ),
    ).toBe("Equity $1,000,000.00 · Convertibles $200,000.00");
    expect(
      formatRaisedBreakdown(
        {
          equity: usd("1000000"),
          convertibles: usd("0"),
          otherCurrencies: [{ amount: "500000", currency: "EUR" }],
        },
        "en-US",
      ),
    ).toBe(
      "Equity $1,000,000.00 · Convertibles $0.00 · Not included (other currencies): €500,000.00",
    );
  });
});
