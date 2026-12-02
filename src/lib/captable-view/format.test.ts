import { describe, expect, test } from "vitest";
import {
  EMPTY_CELL,
  formatAssumptionValue,
  formatIsoDate,
  formatMoney,
  formatPercent,
  formatShares,
  moneyByCurrency,
  relationshipLabel,
} from "./format";
import { CapTableQuerySchema } from "./types";

describe("formatters", () => {
  test("shares keep BigInt precision and follow the locale", () => {
    expect(formatShares("123456789012345678901", "en-US")).toBe(
      "123,456,789,012,345,678,901",
    );
    expect(formatShares("10000000", "pt-BR")).toBe("10.000.000");
    expect(formatShares("-100", "en-US")).toBe("-100");
  });

  test("blankZero renders an em dash for zero", () => {
    expect(formatShares("0", "en-US", { blankZero: true })).toBe(EMPTY_CELL);
    expect(formatShares("5", "en-US", { blankZero: true })).toBe("5");
  });

  test("money uses the ISO currency of the value", () => {
    expect(formatMoney({ amount: "1500000.5", currency: "USD" }, "en-US")).toBe(
      "$1,500,000.50",
    );
    expect(
      formatMoney({ amount: "1234.5", currency: "BRL" }, "pt-BR").replace(
        /\s/g,
        " ",
      ),
    ).toBe("R$ 1.234,50");
  });

  test("ownership fractions render as percentages with two decimals", () => {
    expect(formatPercent("0.4210526316", "en-US")).toBe("42.11%");
    expect(formatPercent("1", "en-US")).toBe("100.00%");
    expect(formatPercent("0.2", "pt-BR").replace(/\s/g, " ")).toBe("20,00%");
  });

  test("dates are formatted in UTC so they never shift a day", () => {
    expect(formatIsoDate("2026-01-01", "en-US")).toBe("Jan 1, 2026");
  });

  test("assumption values dispatch on type", () => {
    expect(
      formatAssumptionValue({ type: "shares", value: "1000" }, "en-US"),
    ).toBe("1,000");
    expect(
      formatAssumptionValue({ type: "percent", value: "0.2" }, "en-US"),
    ).toBe("20.00%");
    expect(
      formatAssumptionValue({ type: "date", value: "2027-06-30" }, "en-US"),
    ).toBe("Jun 30, 2027");
  });

  test("relationship labels fall back to Other", () => {
    expect(relationshipLabel("FOUNDER")).toBe("Founder");
    expect(relationshipLabel("SOMETHING_NEW")).toBe("Other");
  });
});

describe("CapTableQuerySchema", () => {
  test("defaults to fully-diluted and accepts an optional date", () => {
    expect(CapTableQuerySchema.parse({})).toEqual({ mode: "fully-diluted" });
    expect(
      CapTableQuerySchema.parse({ asOf: "2026-02-28", mode: "outstanding" }),
    ).toEqual({ asOf: "2026-02-28", mode: "outstanding" });
  });

  test.each(["2026-02-30", "2026-13-01", "26-01-01", "2026-1-1", "today"])(
    "rejects %s",
    (asOf) => {
      expect(CapTableQuerySchema.safeParse({ asOf }).success).toBe(false);
    },
  );

  test("rejects unknown modes", () => {
    expect(
      CapTableQuerySchema.safeParse({ mode: "as-converted" }).success,
    ).toBe(false);
  });
});

describe("moneyByCurrency", () => {
  test("puts the functional currency first, then the others A-Z", () => {
    expect(
      moneyByCurrency({ EUR: "500000", BRL: "10", USD: "200000" }, "USD"),
    ).toEqual([
      { amount: "200000", currency: "USD" },
      { amount: "10", currency: "BRL" },
      { amount: "500000", currency: "EUR" },
    ]);
  });
});
