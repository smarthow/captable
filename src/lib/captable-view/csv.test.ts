import { describe, expect, test } from "vitest";
import {
  emptyFixture,
  fullyDilutedFixture,
  outstandingFixture,
} from "./__fixtures__/captable-view";
import { capTableCsvFilename, capTableToCsv, escapeCsvCell } from "./csv";

/** First element of a fixture array; fails loudly instead of using `!`. */
const firstOf = <T,>(items: readonly T[]): T => {
  const [item] = items;
  if (item === undefined) throw new Error("fixture is missing an element");
  return item;
};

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

    expect(lines.slice(0, 5)).toEqual([
      "Cap table",
      "As of,2026-11-30",
      "View,Fully diluted",
      "Currency,USD",
      "Ownership,Fraction of total (1 = 100%)",
    ]);
    expect(lines).toContain(
      "Stakeholder,Relationship,Common,Series Seed Preferred,Options,Warrants,Convertibles (as-converted),Total shares,Ownership,Invested (USD)",
    );
    expect(lines).toContain(
      "Ada Placeholder,Founder,4000000,0,0,0,0,4000000,0.3902439024,40.00",
    );
    expect(lines).toContain(
      "Angel Testperson,Investor,0,0,0,0,500000,500000,0.0487804878,0",
    );
    expect(lines).toContain(
      "Unallocated pool,Available for grants,0,0,0,0,0,600000,0.0585365854,",
    );
    expect(lines).toContain(
      "Total,,7000000,1500000,400000,0,750000,10250000,1,",
    );
    expect(lines).toContain(
      '"Total invested (all-time, as of date)",1500100.00 USD',
    );
    expect(lines).toContain(
      "Series Seed Preferred,PREFERRED,1600000,1500000,0,100000,near-limit",
    );
  });

  test("total invested line is empty when the engine does not provide it", () => {
    const csv = capTableToCsv({
      ...fullyDilutedFixture,
      totals: { ...fullyDilutedFixture.totals, invested: null },
    });
    expect(rows(csv)).toContain('"Total invested (all-time, as of date)",');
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
      'Convertible note,CN-01,"Note Holder, ""Test"" Fund",250000.00,,250000.00,1.00,Discount,,250000,,USD',
    );
    expect(lines).toContain(
      "All instruments,Assumed round price per share,1.25 USD",
    );
    expect(lines).toContain("All instruments,Accrued interest,Not included");
    expect(lines).toContain("SAFE-01,Valuation cap,10000000.00 USD");
    expect(lines).toContain("SAFE-01,Discount,0.2");
    expect(lines).toContain("CN-01,Maturity date,2027-06-30");
  });

  test("instruments that cannot convert export empty share cells", () => {
    const [, ...rest] = fullyDilutedFixture.convertibles.rows;
    const first = firstOf(fullyDilutedFixture.convertibles.rows);
    const csv = capTableToCsv({
      ...fullyDilutedFixture,
      convertibles: {
        ...fullyDilutedFixture.convertibles,
        rows: [
          { ...first, asConvertedShares: null, conversionPrice: null },
          ...rest,
        ],
      },
    });

    expect(csv).toContain(
      "Post-money SAFE,SAFE-01,Angel Testperson,500000.00,,500000.00,,Valuation cap,,,,USD",
    );
  });

  test("outstanding export omits options, warrants, convertibles and pool", () => {
    const csv = capTableToCsv(outstandingFixture);
    const lines = rows(csv);

    expect(lines).toContain("View,Outstanding");
    expect(lines).toContain(
      "Stakeholder,Relationship,Common,Series Seed Preferred,Total shares,Ownership,Invested (USD)",
    );
    expect(lines).toContain("Total,,7000000,1500000,8500000,1,");
    expect(csv).not.toContain("Unallocated pool");
    expect(csv).not.toContain("Cy Fictional");
  });

  test("empty cap table still produces a valid header and total", () => {
    const lines = rows(capTableToCsv(emptyFixture));

    expect(lines).toContain(
      "Stakeholder,Relationship,Options,Warrants,Convertibles (as-converted),Total shares,Ownership,Invested (USD)",
    );
    expect(lines).toContain("Total,,0,0,0,0,0,");
    expect(lines).toContain('"Total invested (all-time, as of date)",0 USD');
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
