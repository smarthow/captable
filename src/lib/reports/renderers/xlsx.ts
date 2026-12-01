import {
  assertValidDocument,
  columnDecimals,
  columnHeader,
  isNumericColumn,
  isoDate,
  rawCellText,
} from "../format";
import type {
  ReportCellValue,
  ReportColumn,
  ReportDocument,
  ReportTable,
} from "../types";
import { createZip } from "./zip";

/**
 * Office Open XML (SpreadsheetML) writer producing one worksheet per report
 * table plus a "Summary" sheet with the document metadata. Numbers are
 * written as their exact decimal text (Excel itself stores IEEE doubles),
 * dates as serial numbers with a date format, and text as inline strings.
 */

/** XML 1.0 Char production: tab, LF, CR, >= 0x20, excluding U+FFFE/U+FFFF. */
const isXmlChar = (code: number) =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code !== 0xfffe && code !== 0xffff);

export const escapeXml = (text: string) =>
  Array.from(text)
    .filter((char) => isXmlChar(char.codePointAt(0) ?? 0))
    .join("")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const INVALID_SHEET_CHARS = /[\[\]:*?/\\]/g;

/** Excel sheet names: <= 31 chars, no []:*?/\ and unique (case-insensitive). */
export const sheetNames = (titles: string[]) => {
  const used = new Set<string>();
  return titles.map((title, index) => {
    const base =
      title
        .replace(INVALID_SHEET_CHARS, " ")
        .replace(/^'+|'+$/g, "")
        .trim() || `Sheet${index + 1}`;
    let name = base.slice(0, 31);
    let n = 2;
    while (used.has(name.toLowerCase())) {
      const suffix = ` (${n++})`;
      name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    }
    used.add(name.toLowerCase());
    return name;
  });
};

/** Column letters: 0 -> A, 25 -> Z, 26 -> AA. */
export const columnLetter = (index: number): string => {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

const MS_PER_DAY = 86_400_000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
/** Excel serial date (1900 date system), whole days in UTC. */
export const excelSerial = (date: Date) =>
  Math.round(
    (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) -
      EXCEL_EPOCH) /
      MS_PER_DAY,
  );

// ---- styles -------------------------------------------------------------

type StyleKind = "text" | "shares" | "decimal" | "money" | "percent" | "date";

class StyleBook {
  private readonly numFmts = new Map<string, number>();
  private readonly xfs: { numFmtId: number; bold: boolean }[] = [
    { numFmtId: 0, bold: false }, // 0: default
    { numFmtId: 0, bold: true }, // 1: bold text (headers, totals)
  ];
  private readonly xfIndex = new Map<string, number>();

  private numFmtId(code: string) {
    const existing = this.numFmts.get(code);
    if (existing !== undefined) return existing;
    const id = 164 + this.numFmts.size; // custom formats start at 164
    this.numFmts.set(code, id);
    return id;
  }

  style(kind: StyleKind, decimals: number, bold: boolean) {
    if (kind === "text") return bold ? 1 : 0;
    const fraction = decimals > 0 ? `.${"0".repeat(decimals)}` : "";
    const code =
      kind === "date"
        ? "yyyy-mm-dd"
        : kind === "percent"
          ? `#,##0${fraction}"%"`
          : `#,##0${fraction}`;
    const key = `${code}|${bold}`;
    const existing = this.xfIndex.get(key);
    if (existing !== undefined) return existing;
    this.xfs.push({ numFmtId: this.numFmtId(code), bold });
    const index = this.xfs.length - 1;
    this.xfIndex.set(key, index);
    return index;
  }

  toXml() {
    const numFmts = [...this.numFmts.entries()]
      .map(
        ([code, id]) =>
          `<numFmt numFmtId="${id}" formatCode="${escapeXml(code)}"/>`,
      )
      .join("");
    const xfs = this.xfs
      .map(
        (xf) =>
          `<xf numFmtId="${xf.numFmtId}" fontId="${
            xf.bold ? 1 : 0
          }" fillId="0" borderId="0" xfId="0"${
            xf.numFmtId ? ' applyNumberFormat="1"' : ""
          }${xf.bold ? ' applyFont="1"' : ""}/>`,
      )
      .join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${
      this.numFmts.size
        ? `<numFmts count="${this.numFmts.size}">${numFmts}</numFmts>`
        : ""
    }<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${
      this.xfs.length
    }">${xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

// ---- cells --------------------------------------------------------------

const inlineString = (ref: string, text: string, style: number) =>
  `<c r="${ref}" t="inlineStr"${
    style ? ` s="${style}"` : ""
  }><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;

const valueCell = (
  ref: string,
  value: ReportCellValue,
  column: ReportColumn,
  styles: StyleBook,
  bold: boolean,
) => {
  if (value === null || value === undefined || value === "") {
    return bold ? `<c r="${ref}" s="1"/>` : "";
  }
  if (value instanceof Date) {
    const s = styles.style("date", 0, bold);
    return `<c r="${ref}" s="${s}"><v>${excelSerial(value)}</v></c>`;
  }
  if (typeof value === "boolean") {
    return `<c r="${ref}" t="b"${bold ? ' s="1"' : ""}><v>${
      value ? 1 : 0
    }</v></c>`;
  }
  if (isNumericColumn(column) && typeof value !== "string") {
    const s = styles.style(
      column.type as StyleKind,
      column.type === "shares" ? 0 : columnDecimals(column),
      bold,
    );
    return `<c r="${ref}" s="${s}"><v>${rawCellText(value, column)}</v></c>`;
  }
  return inlineString(ref, rawCellText(value, column), bold ? 1 : 0);
};

const textRow = (rowNumber: number, cells: string[], bold = false) =>
  `<row r="${rowNumber}">${cells
    .map((text, i) =>
      inlineString(`${columnLetter(i)}${rowNumber}`, text, bold ? 1 : 0),
    )
    .join("")}</row>`;

const worksheet = (rows: string[], widths: number[], freezeHeader: boolean) => {
  const cols = widths.length
    ? `<cols>${widths
        .map(
          (w, i) =>
            `<col min="${i + 1}" max="${i + 1}" width="${Math.min(
              Math.max(w, 8),
              60,
            )}" customWidth="1"/>`,
        )
        .join("")}</cols>`
    : "";
  const pane = freezeHeader
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}${cols}<sheetData>${rows.join(
    "",
  )}</sheetData></worksheet>`;
};

const tableSheet = (table: ReportTable, styles: StyleBook) => {
  const header = table.columns.map(columnHeader);
  const widths = header.map((h) => h.length + 2);
  const rows = [textRow(1, header, true)];
  const all = table.totals
    ? [
        ...table.rows.map((r) => ({ r, bold: false })),
        { r: table.totals, bold: true },
      ]
    : table.rows.map((r) => ({ r, bold: false }));

  all.forEach(({ r, bold }, index) => {
    const rowNumber = index + 2;
    const cells = table.columns.map((column, ci) => {
      const text = rawCellText(r[column.key], column);
      widths[ci] = Math.max(widths[ci] ?? 0, text.length + 2);
      return valueCell(
        `${columnLetter(ci)}${rowNumber}`,
        r[column.key],
        column,
        styles,
        bold,
      );
    });
    rows.push(`<row r="${rowNumber}">${cells.join("")}</row>`);
  });

  return worksheet(rows, widths, true);
};

const summarySheet = (doc: ReportDocument) => {
  const pairs: [string, string][] = [
    ["Report", doc.title],
    ...(doc.subtitle
      ? ([["Description", doc.subtitle]] as [string, string][])
      : []),
    ["Company", doc.companyName],
    ...(doc.asOf ? ([["As of", isoDate(doc.asOf)]] as [string, string][]) : []),
    ["Generated at", doc.generatedAt.toISOString()],
    ...(doc.summary ?? []).map((s) => [s.label, s.value] as [string, string]),
  ];
  const rows = pairs.map(([label, value], i) => {
    const n = i + 1;
    return `<row r="${n}">${inlineString(`A${n}`, label, 1)}${inlineString(
      `B${n}`,
      value,
      0,
    )}</row>`;
  });
  (doc.notes ?? []).forEach((note, i) => {
    const n = pairs.length + 2 + i;
    rows.push(
      `<row r="${n}">${inlineString(
        `A${n}`,
        i === 0 ? "Notes" : "",
        1,
      )}${inlineString(`B${n}`, note, 0)}</row>`,
    );
  });
  const labelWidth = Math.max(...pairs.map(([l]) => l.length), 5) + 2;
  return worksheet(rows, [labelWidth, 60], false);
};

export const renderXlsx = (doc: ReportDocument): Uint8Array => {
  assertValidDocument(doc);

  const styles = new StyleBook();
  const names = sheetNames(["Summary", ...doc.tables.map((t) => t.title)]);
  const sheets = [
    summarySheet(doc),
    ...doc.tables.map((t) => tableSheet(t, styles)),
  ];

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="${
    doc.tables.length ? 1 : 0
  }"/></bookViews><sheets>${names
    .map(
      (name, i) =>
        `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${
          i + 1
        }"/>`,
    )
    .join("")}</sheets></workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${
          i + 1
        }" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${
          i + 1
        }.xml"/>`,
    )
    .join("")}<Relationship Id="rId${
    sheets.length + 1
  }" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${
          i + 1
        }.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("")}</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  return createZip([
    { path: "[Content_Types].xml", data: contentTypes },
    { path: "_rels/.rels", data: rootRels },
    { path: "xl/workbook.xml", data: workbook },
    { path: "xl/_rels/workbook.xml.rels", data: workbookRels },
    { path: "xl/styles.xml", data: styles.toXml() },
    ...sheets.map((xml, i) => ({
      path: `xl/worksheets/sheet${i + 1}.xml`,
      data: xml,
    })),
  ]);
};
