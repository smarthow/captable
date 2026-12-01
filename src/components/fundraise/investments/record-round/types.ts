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
