import { describe, expect, it } from "vitest";
import { fixedDecimal } from "../fixed-decimal";
import type { ReportDocument } from "../types";
import { escapeCsv, neutralizeFormula, renderCsv } from "./csv";
import { renderPdf } from "./pdf";
import {
  columnLetter,
  escapeXml,
  excelSerial,
  renderXlsx,
  sheetNames,
} from "./xlsx";
import { crc32, createZip } from "./zip";

const doc = (): ReportDocument => ({
  title: "Cap table",
  companyName: "Acme Robotics, Inc.",
  generatedAt: new Date("2026-01-15T12:00:00Z"),
  asOf: new Date("2025-12-31T23:59:59Z"),
  summary: [{ label: "Fully diluted shares", value: "10,000,000" }],
  tables: [
    {
      title: "Holdings",
      columns: [
        { key: "name", header: "Stakeholder", type: "text" },
        { key: "shares", header: "Shares", type: "shares" },
        { key: "pct", header: "FD %", type: "percent" },
        { key: "amount", header: "Invested", type: "money", currency: "USD" },
        { key: "date", header: "Issued", type: "date" },
      ],
      rows: [
        {
          name: "Jane Founder",
          shares: 8_000_000n,
          pct: fixedDecimal("80"),
          amount: fixedDecimal("80"),
          date: new Date("2024-01-02T00:00:00Z"),
        },
        {
          name: '=HYPERLINK("x"), "Q"',
          shares: 2_000_000n,
          pct: fixedDecimal("20"),
          amount: fixedDecimal("1500000.5"),
          date: null,
        },
      ],
      totals: {
        name: "Total",
        shares: 10_000_000n,
        pct: fixedDecimal("100"),
        amount: fixedDecimal("1500080.5"),
      },
    },
  ],
  notes: ["Fictional data."],
});

/** Reads a STORE-only zip produced by createZip, validating CRCs. */
const readZip = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map<string, string>();
  let pos = 0;
  while (view.getUint32(pos, true) === 0x04034b50) {
    const crc = view.getUint32(pos + 14, true);
    const size = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const name = new TextDecoder().decode(
      bytes.slice(pos + 30, pos + 30 + nameLen),
    );
    const data = bytes.slice(pos + 30 + nameLen, pos + 30 + nameLen + size);
    expect(crc32(data)).toBe(crc);
    files.set(name, new TextDecoder().decode(data));
    pos += 30 + nameLen + size;
  }
  const eocd = bytes.length - 22;
  expect(view.getUint32(eocd, true)).toBe(0x06054b50);
  expect(view.getUint16(eocd + 10, true)).toBe(files.size);
  expect(view.getUint32(eocd + 16, true)).toBe(pos);
  return files;
};

describe("zip", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("writes readable entries", () => {
    const files = readZip(
      createZip([
        { path: "a.txt", data: "hello" },
        { path: "dir/b.txt", data: "wörld" },
      ]),
    );
    expect(files.get("a.txt")).toBe("hello");
    expect(files.get("dir/b.txt")).toBe("wörld");
  });
});

describe("csv", () => {
  it("escapes quotes/commas/newlines and neutralises formulas", () => {
    expect(escapeCsv('a,"b"')).toBe('"a,""b"""');
    expect(neutralizeFormula("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(neutralizeFormula("-1+2")).toBe("'-1+2");
    expect(neutralizeFormula("Jane")).toBe("Jane");
  });

  it("renders a single table with BOM, CRLF, raw values and totals", () => {
    const csv = renderCsv(doc());
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Stakeholder,Shares,FD %,Invested (USD),Issued");
    expect(lines[1]).toBe("Jane Founder,8000000,80.00,80.00,2024-01-02");
    expect(lines[2]).toBe(
      `"'=HYPERLINK(""x""), ""Q""",2000000,20.00,1500000.50,`,
    );
    expect(lines[3]).toBe("Total,10000000,100.00,1500080.50,");
  });

  it("does not neutralise negative numbers in numeric columns", () => {
    const d = doc();
    d.tables[0]?.rows.push({ name: "Adj", shares: -5n });
    expect(renderCsv(d)).toContain("Adj,-5,");
  });

  it("sections multi-table reports", () => {
    const d = doc();
    d.tables.push({
      title: "Classes",
      columns: [{ key: "n", header: "Class", type: "text" }],
      rows: [{ n: "Common" }],
    });
    const lines = renderCsv(d).slice(1).split("\r\n");
    expect(lines.slice(0, 4)).toEqual([
      "Cap table",
      "As of 2025-12-31",
      "",
      "Holdings",
    ]);
    expect(lines).toContain("Classes");
    expect(lines).toContain("Common");
  });
});

describe("xlsx", () => {
  it("helpers", () => {
    expect(columnLetter(0)).toBe("A");
    expect(columnLetter(25)).toBe("Z");
    expect(columnLetter(26)).toBe("AA");
    expect(columnLetter(701)).toBe("ZZ");
    expect(excelSerial(new Date("1900-03-01T00:00:00Z"))).toBe(61);
    expect(excelSerial(new Date("2025-12-31T23:59:59Z"))).toBe(46022);
    expect(escapeXml('<a href="x">&\u0001</a>')).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;",
    );
    expect(
      sheetNames([
        "Summary",
        "a/b:c",
        "summary",
        "x".repeat(40),
        "x".repeat(40),
      ]),
    ).toEqual([
      "Summary",
      "a b c",
      "summary (2)",
      "x".repeat(31),
      `${"x".repeat(27)} (2)`,
    ]);
  });

  it("produces a workbook with summary + table sheets and typed cells", () => {
    const files = readZip(renderXlsx(doc()));
    expect([...files.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    expect(files.get("xl/workbook.xml")).toContain('<sheet name="Summary"');
    expect(files.get("xl/workbook.xml")).toContain('<sheet name="Holdings"');

    const summary = files.get("xl/worksheets/sheet1.xml") ?? "";
    expect(summary).toContain("Acme Robotics, Inc.");
    expect(summary).toContain("2025-12-31");
    expect(summary).toContain("Fictional data.");

    const sheet = files.get("xl/worksheets/sheet2.xml") ?? "";
    expect(sheet).toContain('<c r="B2" s="');
    expect(sheet).toContain("<v>8000000</v>");
    expect(sheet).toContain("<v>1500000.50</v>");
    expect(sheet).toContain("<v>45293</v>"); // 2024-01-02
    expect(sheet).toContain("=HYPERLINK(&quot;x&quot;)"); // inline string, never a formula
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain('state="frozen"');

    const styles = files.get("xl/styles.xml") ?? "";
    expect(styles).toContain('formatCode="#,##0"');
    expect(styles).toContain('formatCode="#,##0.00&quot;%&quot;"');
    expect(styles).toContain('formatCode="yyyy-mm-dd"');
  });
});

describe("pdf", () => {
  it("renders a PDF document", async () => {
    const bytes = await renderPdf(doc(), "en-US");
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1000);
  }, 30_000);

  it("renders wide tables and empty tables", async () => {
    const d = doc();
    d.tables.push({
      title: "Wide",
      columns: Array.from({ length: 9 }, (_, i) => ({
        key: `c${i}`,
        header: `C${i}`,
        type: "shares" as const,
      })),
      rows: [],
    });
    const bytes = await renderPdf(d, "pt-BR");
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  }, 30_000);
});
