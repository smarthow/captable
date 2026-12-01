/**
 * CSV export of a cap table view.
 *
 * Values are written in their raw, machine-readable form (integer share
 * counts, decimal strings, ISO dates, ISO 4217 codes) so that spreadsheets
 * re-import them without locale ambiguity. No arithmetic happens here.
 */
import { relationshipLabel } from "./format";
import type { CapTableView } from "./types";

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

export const capTableCsvFilename = (view: CapTableView) =>
  `captable-${view.mode}-${view.asOf}.csv`;

export const capTableToCsv = (view: CapTableView): string => {
  const fullyDiluted = view.mode === "fully-diluted";
  const lines: string[] = [];

  lines.push(toLine(["Cap table"]));
  lines.push(toLine(["As of", view.asOf]));
  lines.push(
    toLine(["View", fullyDiluted ? "Fully diluted" : "Outstanding"]),
  );
  lines.push(toLine(["Currency", view.currency]));
  lines.push("");

  const header = [
    "Stakeholder",
    "Relationship",
    ...view.shareClasses.map((shareClass) => shareClass.name),
    ...(fullyDiluted ? ["Options", "Warrants"] : []),
    "Total shares",
    "Ownership %",
    `Invested (${view.currency})`,
  ];
  lines.push(toLine(header));

  for (const row of view.rows) {
    lines.push(
      toLine([
        row.name,
        relationshipLabel(row.relationship),
        ...view.shareClasses.map(
          (shareClass) => row.sharesByClass[shareClass.id] ?? "0",
        ),
        ...(fullyDiluted ? [row.options, row.warrants] : []),
        row.total,
        row.ownership,
        row.invested.amount,
      ]),
    );
  }

  if (fullyDiluted) {
    for (const pool of view.pools) {
      lines.push(
        toLine([
          pool.name,
          "Unallocated pool",
          ...view.shareClasses.map(() => "0"),
          "0",
          "0",
          pool.available,
          pool.ownership,
          "",
        ]),
      );
    }

    if (view.convertiblesAsConverted) {
      lines.push(
        toLine([
          "Convertibles (as-converted)",
          "Pro forma",
          ...view.shareClasses.map(() => "0"),
          "0",
          "0",
          view.convertiblesAsConverted.shares,
          view.convertiblesAsConverted.ownership,
          "",
        ]),
      );
    }
  }

  lines.push(
    toLine([
      "Total",
      "",
      ...view.shareClasses.map(
        (shareClass) => view.totals.sharesByClass[shareClass.id] ?? "0",
      ),
      ...(fullyDiluted ? [view.totals.options, view.totals.warrants] : []),
      view.totals.total,
      view.totals.ownership,
      view.totals.invested.amount,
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
        "Ownership %",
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
        toLine(["All instruments", assumption.label, assumptionRaw(assumption)]),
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
  assumption: CapTableView["convertibles"]["assumptions"][number],
) => {
  if (assumption.type === "money") {
    return `${assumption.value.amount} ${assumption.value.currency}`;
  }

  return assumption.value;
};
