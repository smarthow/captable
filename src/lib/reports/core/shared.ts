import { Decimal } from "@/lib/captable/decimal";
import { z } from "zod";
import type { ReportCapTable, ReportCapTableView } from "../data-source";
import type { DecimalLike, ReportParamField } from "../types";

export const viewParams = z.object({
  view: z.enum(["fully-diluted", "outstanding"]).default("fully-diluted"),
});
export type ViewParams = z.infer<typeof viewParams>;

export const VIEW_FIELD: ReportParamField = {
  name: "view",
  label: "View",
  kind: "select",
  options: [
    { value: "fully-diluted", label: "Fully diluted" },
    { value: "outstanding", label: "Outstanding" },
  ],
  defaultValue: "fully-diluted",
};

export const VIEW_LABEL: Record<ReportCapTableView, string> = {
  "fully-diluted": "Fully diluted",
  outstanding: "Outstanding",
};

export const sumBigInt = (values: readonly bigint[]) =>
  values.reduce((acc, value) => acc + value, 0n);

export const sumDecimal = (values: readonly DecimalLike[]) =>
  values.reduce<Decimal>(
    (acc, value) => acc.plus(new Decimal(value.toFixed())),
    new Decimal(0),
  );

/** Formats a bigint with locale grouping for summary blocks. */
export const fmtShares = (value: bigint, locale: string) =>
  new Intl.NumberFormat(locale).format(value);

export const fmtMoney = (
  value: DecimalLike,
  currency: string,
  locale: string,
) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    value.toFixed(2) as unknown as number,
  );

export const capTableNotes = (capTable: ReportCapTable) => [
  `${
    VIEW_LABEL[capTable.view]
  } view. Percentages are computed by the cap table engine over ${capTable.totalShares.toString()} shares.`,
  ...capTable.assumptions,
];
