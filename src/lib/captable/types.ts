/**
 * Types for the pure cap table engine. No I/O, no Prisma, no React: inputs are
 * plain values mapped from the DB by the server layer (see `fromPrisma.ts`).
 *
 * Conventions:
 *  - Share counts are `bigint`.
 *  - Money, prices and rates are `Decimal` (decimal.js). Rates are fractions
 *    (20% discount = 0.2; 8% interest = 0.08).
 *  - Every money value travels with an ISO-4217 `currency`.
 */
import type { Decimal } from "decimal.js";

export const SECURITY_TRANSACTION_TYPES = [
  "ISSUANCE",
  "TRANSFER",
  "CANCELLATION",
  "REPURCHASE",
  "EXERCISE",
  "CONVERSION",
  "SPLIT",
  "RETURN_TO_POOL",
] as const;
export type SecurityTransactionType =
  (typeof SECURITY_TRANSACTION_TYPES)[number];

export const SECURITY_KINDS = [
  "SHARE",
  "OPTION",
  "SAFE",
  "CONVERTIBLE_NOTE",
  "WARRANT",
] as const;
export type SecurityKind = (typeof SECURITY_KINDS)[number];

export type SecurityTransactionStatus = "DRAFT" | "PENDING_APPROVAL" | "POSTED";

/** One ledger row, mirroring prisma `SecurityTransaction`. */
export interface LedgerEntry {
  id: string;
  sequence: bigint;
  type: SecurityTransactionType;
  kind: SecurityKind;
  status: SecurityTransactionStatus;
  effectiveDate: Date;
  quantity: bigint;
  pricePerShare?: Decimal | null;
  amount?: Decimal | null;
  currency: string;
  splitNumerator?: bigint | null;
  splitDenominator?: bigint | null;
  stakeholderId?: string | null;
  counterpartyStakeholderId?: string | null;
  shareClassId?: string | null;
  equityPlanId?: string | null;
  shareId?: string | null;
  optionId?: string | null;
  safeId?: string | null;
  convertibleNoteId?: string | null;
  investmentId?: string | null;
  fundingRoundId?: string | null;
  reversalOfId?: string | null;
  parentTransactionId?: string | null;
}

/** A holder's position in one security as of a date. */
export interface Position {
  stakeholderId: string;
  kind: SecurityKind;
  /** shareId / optionId / safeId / convertibleNoteId (or a synthetic key). */
  securityId: string;
  shareClassId: string | null;
  equityPlanId: string | null;
  /** Shares / options / warrants held. 0 for unconverted convertibles. */
  quantity: bigint;
  /** Outstanding principal for SAFEs and notes. */
  principal: Decimal | null;
  currency: string;
}

export interface EquityPlanInput {
  id: string;
  shareClassId: string;
  /** Shares reserved by the board for the plan (initial + increases). */
  reserved: bigint;
}

export interface PoolState {
  equityPlanId: string;
  shareClassId: string;
  reserved: bigint;
  /** Options granted and still outstanding. */
  granted: bigint;
  /** Shares already issued out of the plan (exercised). */
  exercised: bigint;
  /** reserved - granted - exercised + returned. */
  available: bigint;
}

export interface PositionsSnapshot {
  asOf: Date;
  positions: Position[];
  pools: PoolState[];
}

export type CapTableView = "OUTSTANDING" | "FULLY_DILUTED";

export interface CapTableRow {
  stakeholderId: string;
  /** Issued shares per share class id. */
  sharesByClass: Record<string, bigint>;
  options: bigint;
  warrants: bigint;
  /** Convertibles as-converted (FD view only, 0 otherwise). */
  convertiblesAsConverted: bigint;
  total: bigint;
  /** Fraction of the view's total; rows sum to exactly 1. */
  ownership: Decimal;
}

export interface CapTable {
  view: CapTableView;
  asOf: Date;
  rows: CapTableRow[];
  /** Unallocated pool (FD view only). */
  availablePool: bigint;
  /** Pool ownership fraction (FD view only, 0 otherwise). */
  availablePoolOwnership: Decimal;
  total: bigint;
  /** Human-readable conversion assumptions, shown next to the FD view. */
  assumptions: string[];
}

export interface BuildCapTableOptions {
  view: CapTableView;
  /** As-converted results for outstanding convertibles (FD view). */
  conversions?: readonly ConversionResult[];
  /** Decimal places for ownership fractions (default 10). */
  ownershipScale?: number;
}

// ---------------------------------------------------------------------------
// Instruments & conversion
// ---------------------------------------------------------------------------

/** Built-in conversion methods. Packs may add instrument templates mapped onto these. */
export const CONVERSION_METHODS = [
  "POST_MONEY_SAFE",
  "PRE_MONEY_SAFE",
  "CONVERTIBLE_NOTE",
  "MFN_SAFE",
] as const;
export type ConversionMethod = (typeof CONVERSION_METHODS)[number];

export type InterestMethod = "SIMPLE" | "COMPOUND";
export type InterestCompounding =
  | "DAILY"
  | "MONTHLY"
  | "SEMI_ANNUALLY"
  | "ANNUALLY"
  | "CONTINUOUSLY";

export interface InterestTerms {
  /** Annual rate as a fraction. */
  rate: Decimal;
  method: InterestMethod;
  /** Compounding frequency (COMPOUND only). Defaults to ANNUALLY. */
  compounding?: InterestCompounding;
}

export interface ConvertibleInstrument {
  id: string;
  stakeholderId: string;
  method: ConversionMethod;
  principal: Decimal;
  currency: string;
  issueDate: Date;
  valuationCap?: Decimal | null;
  /** Discount as a fraction (0.2 = 20% off the round price). */
  discountRate?: Decimal | null;
  interest?: InterestTerms | null;
  maturityDate?: Date | null;
}

export interface ConversionContext {
  /** Date of the equity financing (interest accrues until here). */
  conversionDate: Date;
  /** Price per share paid by new money in the round (standard preferred). */
  roundPricePerShare: Decimal;
  /**
   * "Company Capitalization" used for the cap price, per the instrument's
   * definition. For post-money SAFEs this includes all converting SAFEs and
   * the pool; the pro-forma solver computes it — callers rarely set it.
   */
  companyCapitalization: bigint;
  /** Other instruments, for MFN resolution (best terms among later instruments). */
  peers?: readonly ConvertibleInstrument[];
}

export interface ConversionResult {
  instrumentId: string;
  stakeholderId: string;
  /** Principal plus accrued interest. */
  conversionAmount: Decimal;
  conversionPrice: Decimal;
  /** Which price won ("best of" for the holder). */
  priceBasis: "CAP" | "DISCOUNT" | "ROUND_PRICE";
  shares: bigint;
  assumptions: string[];
}

// ---------------------------------------------------------------------------
// Pro-forma priced round
// ---------------------------------------------------------------------------

export interface RoundInvestment {
  stakeholderId: string;
  amount: Decimal;
}

export interface ProFormaRoundInput {
  roundDate: Date;
  currency: string;
  /** Pre-money valuation (the "headline" pre). */
  preMoneyValuation: Decimal;
  investments: readonly RoundInvestment[];
  /** Pre-round fully-diluted shares excluding convertibles and the unallocated pool. */
  existingSharesAndGrants: bigint;
  /** Unallocated pool before the round. */
  existingAvailablePool: bigint;
  /**
   * Target unallocated pool as a fraction of the post-money FD capitalization.
   * The increase is created pre-money ("option pool shuffle"), diluting only
   * existing holders. Omit to keep the current pool.
   */
  targetPoolPct?: Decimal | null;
  convertibles: readonly ConvertibleInstrument[];
  /** Price rounding (decimal places, default 4, rounded down). */
  priceScale?: number;
}

export interface ProFormaRoundResult {
  pricePerShare: Decimal;
  preMoneyFullyDilutedShares: bigint;
  poolIncrease: bigint;
  postMoneyAvailablePool: bigint;
  conversions: ConversionResult[];
  newInvestorShares: Array<{ stakeholderId: string; shares: bigint; amount: Decimal }>;
  postMoneyFullyDilutedShares: bigint;
  postMoneyValuation: Decimal;
  assumptions: string[];
}

// ---------------------------------------------------------------------------
// Company-level templates (stored as JSON in CompanySettings)
// ---------------------------------------------------------------------------

export interface VestingTemplate {
  id: string;
  name: string;
  /** Total vesting period in months (e.g. 48). */
  vestingMonths: number;
  /** Cliff in months (e.g. 12). 0 = no cliff. */
  cliffMonths: number;
  /** Vesting frequency in months after the cliff (1 = monthly). */
  frequencyMonths: number;
  acceleration?: "NONE" | "SINGLE_TRIGGER" | "DOUBLE_TRIGGER";
}

export interface InstrumentTemplate {
  /** Template code, e.g. "POST_MONEY_SAFE", "BR_MUTUO_CONVERSIVEL". */
  code: string;
  name: string;
  kind: SecurityKind;
  method: ConversionMethod;
  enabled: boolean;
  /** Default terms pre-filled in forms. */
  defaults?: {
    discountRate?: string;
    interestRate?: string;
    interestMethod?: InterestMethod;
    termMonths?: number;
  };
}
