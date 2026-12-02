/**
 * Serializable view models shared by the fundraise router, the UI, the REST
 * API and MCP tools. Money and ratios are decimal strings, share counts are
 * integer strings (BigInt-safe). Components only format these values; every
 * calculation happens on the server (engine / issuance plan).
 */

import type { ValidationIssue } from "@/lib/jurisdictions/types";

/**
 * Issue raised by the core authorized-shares check or the company's
 * jurisdiction pack. `severity: "error"` blocks recording.
 */
export type PackWarningView = ValidationIssue & {
  /** Pack that produced the list, e.g. "US-DE", "BR", "GENERIC". */
  jurisdictionCode?: string;
};

/** Mirrors prisma `FundingRoundStatusEnum`. */
export type FundingRoundStatusView =
  | "SCENARIO"
  | "DRAFT"
  | "CLOSED"
  | "CANCELLED";

export type FundingRoundView = {
  id: string;
  name: string;
  roundType: string | null;
  status: FundingRoundStatusView;
  currency: string;
  shareClassName: string | null;
  closingDate: string | null;
  pricePerShare: string | null;
  preMoneyValuation: string | null;
  postMoneyValuation: string | null;
  amountRaised: string;
  sharesIssued: string;
  investorCount: number;
  documentCount: number;
};

export type InvestmentView = {
  id: string;
  roundId: string | null;
  roundName: string | null;
  stakeholderId: string;
  stakeholderName: string;
  shareClassName: string;
  date: string;
  amount: string;
  currency: string;
  originalAmount: string;
  originalCurrency: string;
  fxRate: string;
  fxDate: string | null;
  shares: string;
};

export type IssuancePreviewView = {
  currency: string;
  pricePerShare: string;
  totalAmount: string;
  totalShares: string;
  issuances: {
    stakeholderId: string;
    originalAmount: string;
    originalCurrency: string;
    fxRate: string;
    amount: string;
    shares: string;
    residual: string;
    sharesOverridden: boolean;
  }[];
  warnings: PackWarningView[];
};

export type ProFormaRowView = {
  key: string;
  label: string;
  kind: "existing" | "pool" | "converted" | "new-investor";
  preShares: string;
  postShares: string;
  prePct: string;
  postPct: string;
};

export type ProFormaView = {
  currency: string;
  pricePerShare: string;
  preMoneyValuation: string;
  newMoney: string;
  postMoneyValuation: string;
  preRoundFullyDiluted: string;
  postRoundFullyDiluted: string;
  poolTopUpShares: string;
  newMoneyShares: string;
  conversionShares: string;
  unallocatedNewMoney: string;
  rows: ProFormaRowView[];
  assumptions: string[];
  warnings: PackWarningView[];
};
