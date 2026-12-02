import type { TRoundDetails, TRoundInvestor } from "@/lib/fundraise/schema";

export type Option = { id: string; name: string };

export type RecordRoundOptions = {
  /** Company functional currency (CompanySettings.functionalCurrency). */
  currency: string;
  shareClasses: Option[];
  stakeholders: Option[];
};

export type RecordRoundFormValues = {
  details: TRoundDetails;
  investors: TRoundInvestor[];
};

/**
 * Value for `<input type="date">`: dates already parsed by the schema (when
 * going Back) are shown as `YYYY-MM-DD` (UTC, as parsed); strings as typed.
 */
export const dateInputValue = (value: unknown): string =>
  value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value ?? "");
