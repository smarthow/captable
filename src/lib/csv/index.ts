import Papa from "papaparse";

// Characters that make spreadsheet apps (Excel, Sheets, LibreOffice) treat a
// cell as a formula. See OWASP "CSV Injection".
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Neutralises spreadsheet formula injection in a single CSV cell.
 * Only user-controlled text is escaped; numbers (including negatives) are
 * kept as-is so they remain numeric when opened in a spreadsheet.
 */
export const sanitizeCsvCell = (value: unknown): unknown => {
  if (typeof value !== "string") {
    return value;
  }

  return FORMULA_PREFIX.test(value) ? `'${value}` : value;
};

/** Serialises rows to CSV with every header and cell sanitised. */
export const toCsv = (fields: string[], data: unknown[][]): string =>
  Papa.unparse({
    fields: fields.map((field) => String(sanitizeCsvCell(field))),
    data: data.map((row) => row.map(sanitizeCsvCell)),
  });
