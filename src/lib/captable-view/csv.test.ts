import { describe, expect, test } from "vitest";
import {
  emptyFixture,
  fullyDilutedFixture,
  outstandingFixture,
} from "./__fixtures__/captable-view";
import { capTableCsvFilename, capTableToCsv, escapeCsvCell } from "./csv";

const rows = (csv: string) => csv.split("\r\n");

describe("escapeCsvCell", () => {
  test.each([
    ["plain", "plain"],
    ["a,b", '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ["line\nbreak", '"line\nbreak"'],
    ["=HYPERLINK(1)", "'=HYPERLINK(1)"],
    ["+cmd", "'+cmd"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["-2+3", "'-2+3"],
    ["-150", "-150"],
    ["-12.5", "-12.5"],
    ["10000000", "10000000"],
  ])("%j → %j", (input, expected) => {
    expect(escapeCsvCell(input)).toBe(expected);
  });

  test("null and undefined become empty cells", () => {
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
  });
});

describe("capTableToCsv", () => {
  test("fully-diluted export carries metadata, matrix, pool, totals and classes", () => {
    const lines = rows(capTableToCsv(fullyDilutedFixture));

    expect(lines.slice(0, 4)).toEqual([
      "Cap table",
      "As of,2026-11-30",
      "View,Fully diluted",
      "Currency,USD",
    ]);
    expect(lines).toContain(
      "Stakeholder,Relationship,Common,Series Seed Preferred,Options,Warrants,Total shares,Ownership %,Invested (USD)",
    );
    expect(lines).toContain(
      "Ada Placeholder,Founder,4000000,0,0,0,4000000,42.1053,40.00",
    );
    expect(lines).toContain(
      "2026 Equity Incentive Plan,Unallocated pool,0,0,0,0,600000,6.3158,",
    );
    expect(lines).toContain(
      "Total,,7000000,1500000,400000,0,9500000,100,1500070.00",
    );
    expect(lines).toContain(
      "Series Seed Preferred,PREFERRED,1600000,1500000,0,100000,near-limit",
    );
  });

  test("raw values keep full precision (no float rounding)", () => {
    const csv = capTableToCsv({
      ...fullyDilutedFixture,
      totals: {
        ...fullyDilutedFixture.totals,
        total: "123456789012345678901",
        invested: { amount: "0.000000000000000001", currency: "USD" },
      },
    });

    expect(csv).toContain("123456789012345678901");
    expect(csv).toContain("0.000000000000000001");
  });

  test("convertibles section lists instruments and every assumption", () => {
    const lines = rows(capTableToCsv(fullyDilutedFixture));

    expect(lines).toContain(
      'Convertible note,CN-01,"Note Holder, ""Test"" Fund",250000.00,12500.00,262500.00,1.00,Discount,Series A Preferred,262500,2.6200,USD',
    );
    expect(lines).toContain(
      "All instruments,Assumed round price per share,1.25 USD",
    );
    expect(lines).toContain("SAFE-01,Valuation cap,10000000.00 USD");
    expect(lines).toContain("CN-01,Maturity date,2027-06-30");
  });

  test("outstanding export omits options, warrants and pools", () => {
    const csv = capTableToCsv(outstandingFixture);
    const lines = rows(csv);

    expect(lines).toContain("View,Outstanding");
    expect(lines).toContain(
      "Stakeholder,Relationship,Common,Series Seed Preferred,Total shares,Ownership %,Invested (USD)",
    );
    expect(csv).not.toContain("Unallocated pool");
    expect(csv).not.toContain("Cy Fictional");
  });

  test("includes the as-converted row when convertibles count toward FD", () => {
    const csv = capTableToCsv({
      ...fullyDilutedFixture,
      convertiblesAsConverted: { shares: "788815", ownership: "7.6" },
    });

    expect(csv).toContain(
      "Convertibles (as-converted),Pro forma,0,0,0,0,788815,7.6,",
    );
  });

  test("empty cap table still produces a valid header and total", () => {
    const lines = rows(capTableToCsv(emptyFixture));

    expect(lines).toContain(
      "Stakeholder,Relationship,Options,Warrants,Total shares,Ownership %,Invested (USD)",
    );
    expect(lines).toContain("Total,,0,0,0,0,0");
    expect(lines.join("\n")).not.toContain("Convertibles (pro forma)");
  });

  test("uses CRLF line endings with a trailing newline", () => {
    const csv = capTableToCsv(emptyFixture);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.replace(/\r\n/g, "")).not.toMatch(/[\r]/);
  });

  test("filename encodes mode and date", () => {
    expect(capTableCsvFilename(fullyDilutedFixture)).toBe(
      "captable-fully-diluted-2026-11-30.csv",
    );
  });
});
