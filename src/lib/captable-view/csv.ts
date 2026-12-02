/**
 * CSV export of a cap table view.
 *
 * Values are written in their raw, machine-readable form (integer share
 * counts, decimal strings, ISO dates, ISO 4217 codes) so that spreadsheets
 * re-import them without locale ambiguity. No arithmetic happens here.
 */
import { relationshipLabel } from "./format";
import type { CapTableViewModel } from "./types";

type Cell = string | null | undefined;

// Leading characters that make spreadsheet apps evaluate a cell as a formula.
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const NUMERIC = /^-?\d+(\.\d+)?$/;

/**
 * Escapes one CSV field (RFC 4180) and neutralises spreadsheet formula
 * injection for free-text values (stakeholder names, labels…). Plain numbers,
 * including negative ones, are left untouched.
 */
export const escapeCsvCell = (value: Cell): string => {
  if (value === null || value === undefined) {
    return "";
  }

  let text = value;

  if (FORMULA_TRIGGER.test(text) && !NUMERIC.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
};

const toLine = (cells: Cell[]) => cells.map(escapeCsvCell).join(",");

export const TOTAL_INVESTED_LABEL = "Total invested (all-time, as of date)";

export const capTableCsvFilename = (view: CapTableViewModel) =>
  `captable-${view.mode}-${view.asOf}.csv`;

export const capTableToCsv = (view: CapTableViewModel): string => {
  const fullyDiluted = view.mode === "fully-diluted";
  const lines: string[] = [];
  // Instruments, options and warrants only count in the fully-diluted view.
  const dilutiveColumns = (values: {
    options: string;
    warrants: string;
    convertibles: string;
  }) =>
    fullyDiluted ? [values.options, values.warrants, values.convertibles] : [];
  const emptyClassCells = view.shareClasses.map(() => "0");

  lines.push(toLine(["Cap table"]));
  lines.push(toLine(["As of", view.asOf]));
  lines.push(toLine(["View", fullyDiluted ? "Fully diluted" : "Outstanding"]));
  lines.push(toLine(["Currency", view.currency]));
  lines.push(toLine(["Ownership", "Fraction of total (1 = 100%)"]));
  lines.push("");

  lines.push(
    toLine([
      "Stakeholder",
      "Relationship",
      ...view.shareClasses.map((shareClass) => shareClass.name),
      ...(fullyDiluted
        ? ["Options", "Warrants", "Convertibles (as-converted)"]
        : []),
      "Total shares",
      "Ownership",
      `Invested (${view.currency})`,
    ]),
  );

  for (const row of view.rows) {
    lines.push(
      toLine([
        row.name,
        relationshipLabel(row.relationship),
        ...view.shareClasses.map(
          (shareClass) => row.sharesByClass[shareClass.id] ?? "0",
        ),
        ...dilutiveColumns(row),
        row.total,
        row.ownership,
        row.invested?.amount,
      ]),
    );
  }

  if (fullyDiluted && view.pool) {
    lines.push(
      toLine([
        "Unallocated pool",
        "Available for grants",
        ...emptyClassCells,
        ...dilutiveColumns({ options: "0", warrants: "0", convertibles: "0" }),
        view.pool.available,
        view.pool.ownership,
        "",
      ]),
    );
  }

  lines.push(
    toLine([
      "Total",
      "",
      ...view.shareClasses.map(
        (shareClass) => view.totals.sharesByClass[shareClass.id] ?? "0",
      ),
      ...dilutiveColumns(view.totals),
      view.totals.total,
      view.totals.ownership,
      // Total invested is all-time (incl. exited holders), not a column sum.
      "",
    ]),
  );
  lines.push(
    toLine([
      TOTAL_INVESTED_LABEL,
      view.totals.invested
        ? `${view.totals.invested.amount} ${view.totals.invested.currency}`
        : "",
    ]),
  );

  lines.push("");
  lines.push(toLine(["Share classes"]));
  lines.push(
    toLine([
      "Share class",
      "Type",
      "Authorized",
      "Issued",
      "Reserved",
      "Available",
      "Status",
    ]),
  );
  for (const shareClass of view.shareClasses) {
    lines.push(
      toLine([
        shareClass.name,
        shareClass.classType,
        shareClass.authorized,
        shareClass.issued,
        shareClass.reserved,
        shareClass.available,
        shareClass.usage,
      ]),
    );
  }

  if (view.convertibles.rows.length > 0) {
    lines.push("");
    lines.push(toLine(["Convertibles (pro forma)"]));
    lines.push(
      toLine([
        "Instrument",
        "ID",
        "Holder",
        "Principal",
        "Accrued interest",
        "Conversion amount",
        "Conversion price",
        "Method",
        "Converts into",
        "As-converted shares",
        "Ownership (post-money)",
        "Currency",
      ]),
    );
    for (const row of view.convertibles.rows) {
      lines.push(
        toLine([
          row.instrumentLabel,
          row.publicId,
          row.holderName,
          row.principal.amount,
          row.accruedInterest?.amount,
          row.conversionAmount.amount,
          row.conversionPrice?.amount,
          row.conversionMethod,
          row.targetShareClassName,
          row.asConvertedShares,
          row.ownership,
          row.principal.currency,
        ]),
      );
    }

    lines.push("");
    lines.push(toLine(["Conversion assumptions"]));
    lines.push(toLine(["Scope", "Assumption", "Value"]));
    for (const assumption of view.convertibles.assumptions) {
      lines.push(
        toLine([
          "All instruments",
          assumption.label,
          assumptionRaw(assumption),
        ]),
      );
    }
    for (const row of view.convertibles.rows) {
      for (const assumption of row.assumptions) {
        lines.push(
          toLine([row.publicId, assumption.label, assumptionRaw(assumption)]),
        );
      }
    }
  }

  // CRLF line endings per RFC 4180; trailing newline for POSIX tools.
  return `${lines.join("\r\n")}\r\n`;
};

const assumptionRaw = (
  assumption: CapTableViewModel["convertibles"]["assumptions"][number],
) => {
  if (assumption.type === "money") {
    return `${assumption.value.amount} ${assumption.value.currency}`;
  }

  return assumption.value;
};
