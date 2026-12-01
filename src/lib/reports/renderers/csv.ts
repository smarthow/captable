import {
  assertValidDocument,
  columnHeader,
  isoDate,
  rawCellText,
} from "../format";
import type { ReportColumn, ReportDocument, ReportTable } from "../types";

// Characters that make spreadsheet apps evaluate a cell as a formula.
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/**
 * Neutralises CSV/formula injection for free-text cells (OWASP): user
 * controlled strings such as stakeholder names must never be executed by
 * Excel/Sheets. Numeric columns are left alone so negative numbers survive.
 */
export const neutralizeFormula = (text: string) =>
  FORMULA_TRIGGER.test(text) ? `'${text}` : text;

export const escapeCsv = (text: string) =>
  /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

const cell = (text: string, column?: ReportColumn) =>
  escapeCsv(
    !column || column.type === "text" ? neutralizeFormula(text) : text,
  );

const tableLines = (table: ReportTable) => {
  const lines = [table.columns.map((c) => cell(columnHeader(c))).join(",")];
  const rows = table.totals ? [...table.rows, table.totals] : table.rows;
  for (const row of rows) {
    lines.push(
      table.columns
        .map((column) => cell(rawCellText(row[column.key], column), column))
        .join(","),
    );
  }
  return lines;
};

/**
 * Renders a report as RFC 4180 CSV (CRLF line endings, UTF-8 BOM so Excel
 * detects the encoding). A single-table report is a plain table; multi-table
 * reports emit each table preceded by its title and separated by a blank line.
 */
export const renderCsv = (doc: ReportDocument): string => {
  assertValidDocument(doc);

  const lines: string[] = [];
  if (doc.tables.length === 1) {
    lines.push(...tableLines(doc.tables[0] as ReportTable));
  } else {
    lines.push(cell(doc.title));
    if (doc.asOf) lines.push(cell(`As of ${isoDate(doc.asOf)}`));
    doc.tables.forEach((table, index) => {
      lines.push("");
      if (index > 0 || table.title) lines.push(cell(table.title));
      lines.push(...tableLines(table));
    });
  }

  return `﻿${lines.join("\r\n")}\r\n`;
};
