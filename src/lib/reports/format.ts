import type {
  DecimalLike,
  ReportCellValue,
  ReportColumn,
  ReportDocument,
} from "./types";

const DEFAULT_DECIMALS: Record<string, number> = {
  decimal: 4,
  money: 2,
  percent: 2,
};

export const isDecimalLike = (value: unknown): value is DecimalLike =>
  typeof value === "object" &&
  value !== null &&
  !(value instanceof Date) &&
  typeof (value as DecimalLike).toFixed === "function";

export const columnDecimals = (column: ReportColumn) =>
  column.decimals ?? DEFAULT_DECIMALS[column.type] ?? 0;

/** ISO `YYYY-MM-DD` in UTC, the canonical date format for data exports. */
export const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Machine-readable cell text used by CSV and as the source of numeric XLSX
 * cells: no thousands separators, `.` decimal point, ISO dates, and exact
 * decimal strings (never routed through JS floats).
 */
export const rawCellText = (
  value: ReportCellValue,
  column: ReportColumn,
): string => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return isoDate(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") return value ? "true" : "false";
  if (isDecimalLike(value)) return value.toFixed(columnDecimals(column));
  return String(value);
};

/**
 * Human-readable, locale-aware cell text used by the PDF renderer.
 * Decimal strings are passed to Intl as strings so no precision is lost.
 */
export const displayCellText = (
  value: ReportCellValue,
  column: ReportColumn,
  locale: string,
): string => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      timeZone: "UTC",
    }).format(value);
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "bigint") {
    return new Intl.NumberFormat(locale).format(value);
  }
  if (isDecimalLike(value)) {
    const decimals = columnDecimals(column);
    const fixed = value.toFixed(decimals);
    const options: Intl.NumberFormatOptions = {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    };
    if (column.type === "money" && column.currency) {
      options.style = "currency";
      options.currency = column.currency;
    }
    // Intl accepts exact decimal strings (ES2023 Intl.NumberFormat v3).
    const formatted = new Intl.NumberFormat(locale, options).format(
      fixed as unknown as number,
    );
    return column.type === "percent" ? `${formatted}%` : formatted;
  }
  return String(value);
};

const NUMERIC_TYPES = new Set(["shares", "decimal", "money", "percent"]);
export const isNumericColumn = (column: ReportColumn) =>
  NUMERIC_TYPES.has(column.type);

/** Header label including the currency for money columns, e.g. "Amount (USD)". */
export const columnHeader = (column: ReportColumn) =>
  column.type === "money" && column.currency
    ? `${column.header} (${column.currency})`
    : column.header;

/** Validates invariants every renderer relies on; throws on violation. */
export const assertValidDocument = (doc: ReportDocument) => {
  if (doc.tables.length === 0) {
    throw new Error(`Report "${doc.title}" has no tables`);
  }
  for (const table of doc.tables) {
    const keys = new Set<string>();
    for (const column of table.columns) {
      if (keys.has(column.key)) {
        throw new Error(
          `Duplicate column key "${column.key}" in table "${table.title}"`,
        );
      }
      keys.add(column.key);
      if (column.type === "money" && !column.currency) {
        throw new Error(
          `Money column "${column.key}" in table "${table.title}" has no currency`,
        );
      }
    }
    for (const row of [
      ...table.rows,
      ...(table.totals ? [table.totals] : []),
    ]) {
      for (const column of table.columns) {
        const value = row[column.key];
        if (typeof value === "number") {
          throw new Error(
            `Column "${column.key}" in table "${table.title}" received a JS number; use bigint for shares and Decimal for amounts`,
          );
        }
      }
    }
  }
};

/** Safe file-name slug: lowercase ascii, digits and dashes. */
export const slugify = (input: string) =>
  input
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "report";

export const reportFilename = (
  reportId: string,
  doc: Pick<ReportDocument, "asOf" | "generatedAt">,
  extension: string,
) =>
  `${slugify(reportId)}-${isoDate(doc.asOf ?? doc.generatedAt)}.${extension}`;
