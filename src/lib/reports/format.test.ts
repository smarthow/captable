import { describe, expect, it } from "vitest";
import { fixedDecimal } from "./fixed-decimal";
import {
  assertValidDocument,
  columnHeader,
  displayCellText,
  rawCellText,
  reportFilename,
  slugify,
} from "./format";
import type { ReportColumn, ReportDocument } from "./types";

const col = (type: ReportColumn["type"], extra: Partial<ReportColumn> = {}) =>
  ({ key: "v", header: "Value", type, ...extra }) as ReportColumn;

describe("rawCellText", () => {
  it("keeps bigint share counts exact beyond 2^53", () => {
    expect(rawCellText(9_007_199_254_740_993n, col("shares"))).toBe(
      "9007199254740993",
    );
  });

  it("formats decimals with fixed places without float rounding", () => {
    expect(
      rawCellText(fixedDecimal("0.295"), col("money", { currency: "USD" })),
    ).toBe("0.30");
    expect(
      rawCellText(fixedDecimal("0.00001"), col("decimal", { decimals: 5 })),
    ).toBe("0.00001");
    expect(rawCellText(fixedDecimal("12.345"), col("percent"))).toBe("12.35");
    expect(rawCellText(fixedDecimal("1.5"), col("decimal"))).toBe("1.5000");
  });

  it("renders dates as ISO UTC days and empties as blank", () => {
    expect(rawCellText(new Date("2025-12-31T23:59:59Z"), col("date"))).toBe(
      "2025-12-31",
    );
    expect(rawCellText(null, col("text"))).toBe("");
    expect(rawCellText(undefined, col("text"))).toBe("");
    expect(rawCellText(true, col("boolean"))).toBe("true");
  });
});

describe("displayCellText", () => {
  it("uses locale grouping and currency symbols", () => {
    expect(displayCellText(1234567n, col("shares"), "en-US")).toBe("1,234,567");
    expect(displayCellText(1234567n, col("shares"), "pt-BR")).toBe("1.234.567");
    expect(
      displayCellText(
        fixedDecimal("1234.5"),
        col("money", { currency: "BRL" }),
        "pt-BR",
      ),
    ).toBe("R$\u00a01.234,50");
    expect(displayCellText(fixedDecimal("15"), col("percent"), "en-US")).toBe(
      "15.00%",
    );
  });

  it("does not lose precision on large decimal amounts", () => {
    expect(
      displayCellText(
        fixedDecimal("12345678901234567.89"),
        col("money", { currency: "USD" }),
        "en-US",
      ),
    ).toBe("$12,345,678,901,234,567.89");
  });
});

describe("assertValidDocument", () => {
  const base = (): ReportDocument => ({
    title: "T",
    companyName: "C",
    generatedAt: new Date(),
    tables: [{ title: "x", columns: [col("shares")], rows: [{ v: 1n }] }],
  });

  it("accepts a valid document", () => {
    expect(() => assertValidDocument(base())).not.toThrow();
  });

  it("rejects JS numbers, missing currencies, duplicate keys and empty docs", () => {
    const withNumber = base();
    (withNumber.tables[0]?.rows[0] as Record<string, unknown>).v = 1;
    expect(() => assertValidDocument(withNumber)).toThrow(/JS number/);

    const noCurrency = base();
    noCurrency.tables[0]?.columns.splice(0, 1, col("money"));
    expect(() => assertValidDocument(noCurrency)).toThrow(/no currency/);

    const dup = base();
    dup.tables[0]?.columns.push(col("text"));
    expect(() => assertValidDocument(dup)).toThrow(/Duplicate/);

    expect(() => assertValidDocument({ ...base(), tables: [] })).toThrow(
      /no tables/,
    );
  });
});

describe("naming helpers", () => {
  it("adds currency to money headers", () => {
    expect(
      columnHeader(col("money", { currency: "EUR", header: "Amount" })),
    ).toBe("Amount (EUR)");
  });

  it("builds safe, dated filenames", () => {
    expect(slugify("Posição em 31/12 — BR")).toBe("posicao-em-31-12-br");
    expect(slugify("../../etc")).toBe("etc");
    expect(slugify("")).toBe("report");
    expect(
      reportFilename(
        "us-de.franchise-tax",
        {
          generatedAt: new Date("2026-01-02T10:00:00Z"),
          asOf: new Date("2025-12-31T23:59:59Z"),
        },
        "pdf",
      ),
    ).toBe("us-de-franchise-tax-2025-12-31.pdf");
  });
});
