/**
 * Types for the pure cap table engine. No I/O, no Prisma, no React: inputs are
 * plain values mapped from the DB by the server layer (see `from-prisma.ts`).
 *
 * Conventions:
 *  - Share counts are `bigint`.
 *  - Money, prices and rates are `Decimal` (from ./decimal). Rates are fractions
 *    (20% discount = 0.2; 8% interest = 0.08).
 *  - Every money value travels with an ISO-4217 `currency`.
 *
 * See CONTRACT.md for the full list of exports.
 */
import type { Decimal } from "./decimal";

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

export const SECURITY_TRANSACTION_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "POSTED",
] as const;
export type SecurityTransactionStatus =
  (typeof SECURITY_TRANSACTION_STATUSES)[number];

/**
 * One ledger row, mirroring prisma `SecurityTransaction` (fields the engine
 * needs). `fromStakeholderId` is debited, `toStakeholderId` is credited.
 */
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
  fromStakeholderId?: string | null;
  toStakeholderId?: string | null;
  shareClassId?: string | null;
  equityPlanId?: string | null;
  shareId?: string | null;
  optionId?: string | null;
  safeId?: string | null;
  convertibleNoteId?: string | null;
  investmentId?: string | null;
  fundingRoundId?: string | null;
  certificateNumber?: string | null;
  reversalOfId?: string | null;
  parentTransactionId?: string | null;
  /**
   * `amount` translated into the company's functional currency with stored FX
   * (e.g. the linked Investment's `amount`, or originalAmount × fxRate). Only
   * needed when `currency` differs from the functional currency; without it a
   * foreign amount is kept per currency but left out of functional totals.
   */
  amountInFunctionalCurrency?: Decimal | null;
}

/** A holder's position in one security as of a date. */
export interface Position {
  stakeholderId: string;
  kind: SecurityKind;
  /** shareId / optionId / safeId / convertibleNoteId, or a synthetic lot key. */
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
  /**
   * What happens to cancelled/expired options. RETURN_TO_POOL (default) frees
   * the shares for new grants; RETIRE removes them from the plan.
   */
  cancellationBehavior?: "RETURN_TO_POOL" | "RETIRE";
}

export interface PoolState {
  equityPlanId: string;
  shareClassId: string;
  reserved: bigint;
  /** Options granted and still outstanding. */
  granted: bigint;
  /** Shares already issued out of the plan (exercised). */
  exercised: bigint;
  /** Cancelled options removed from the plan (RETIRE behavior). */
  retired: bigint;
  /** Shares returned via RETURN_TO_POOL entries (e.g. repurchased unvested). */
  returned: bigint;
  /** reserved - granted - exercised - retired + returned. */
  available: bigint;
}

export interface PositionsSnapshot {
  asOf: Date;
  positions: Position[];
  pools: PoolState[];
  /**
   * Cash paid for SHARE issuances per stakeholder as of the date (sum of
   * ISSUANCE `amount`, in the ledger's functional currency). Transfers and
   * repurchases do not change it.
   */
  investedByStakeholder: Record<string, Decimal>;
  /** Functional currency used for `investedByStakeholder`. */
  functionalCurrency?: string | null;
  /** Raw cash paid per stakeholder, per ISO-4217 currency (functional included). */
  investedByStakeholderByCurrency?: Record<string, Record<string, Decimal>>;
  /**
   * True when some cash was paid in another currency without a stored FX
   * conversion, so it is missing from the functional totals; show the
   * per-currency amounts alongside.
   */
  investedInOtherCurrencies?: boolean;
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
  /** Shares counted in this view. */
  total: bigint;
  /** Fraction of the view's total; rows (+ pool in FD) sum to exactly 1. */
  ownership: Decimal;
  /**
   * Cash paid for share issuances, in the functional currency (foreign amounts
   * only when they carry a stored FX conversion).
   */
  invested: Decimal;
  /** Raw cash paid per ISO-4217 currency (functional included). */
  investedByCurrency?: Record<string, Decimal>;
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
  /**
   * All cash paid for SHARE issuances as of the date, including holders who
   * have fully exited (so it may exceed the sum of `rows[].invested`).
   */
  totalInvested: Decimal;
  /** Functional currency of `totalInvested` / `rows[].invested`. */
  functionalCurrency?: string | null;
  /** Raw cash paid per ISO-4217 currency, all holders incl. exited. */
  investedByCurrency?: Record<string, Decimal>;
  /** See PositionsSnapshot.investedInOtherCurrencies. */
  investedInOtherCurrencies?: boolean;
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

/** Conversion formulas implemented by the engine. */
export const CONVERSION_METHODS = [
  "POST_MONEY_SAFE",
  "PRE_MONEY_SAFE",
  "MFN_SAFE",
  "CONVERTIBLE_NOTE",
] as const;
export type ConversionMethod = (typeof CONVERSION_METHODS)[number];

/**
 * Well-known instrument template codes (CompanySettings.instrumentTemplates
 * `code`). Packs may define more; each template declares its `method`.
 */
export const INSTRUMENT_TEMPLATE_CODES = [
  "POST_MONEY_SAFE",
  "PRE_MONEY_SAFE",
  "CONVERTIBLE_NOTE",
  "KISS",
  "BR_MUTUO_CONVERSIVEL",
  "BR_INVESTIMENTO_ANJO",
] as const;
export type InstrumentTemplateCode = (typeof INSTRUMENT_TEMPLATE_CODES)[number];

export interface ConvertibleInstrument {
  id: string;
  stakeholderId: string;
  /** Conversion formula, from the instrument's template (`InstrumentTemplate.method`). */
  method: ConversionMethod;
  principal: Decimal;
  currency: string;
  issueDate: Date;
  valuationCap?: Decimal | null;
  /** Discount as a fraction (0.2 = 20% off the round price). */
  discountRate?: Decimal | null;
  /**
   * Interest accrued up to the conversion date, computed by the caller
   * (W6's `src/lib/captable/interest.ts`). Converts together with principal.
   */
  accruedInterest?: Decimal | null;
  maturityDate?: Date | null;
}

export interface ConversionContext {
  /** Date of the equity financing. */
  conversionDate: Date;
  /** Price per share paid by new money in the round (standard preferred). */
  roundPricePerShare: Decimal;
  /**
   * "Company Capitalization" used for the cap price, per the instrument's
   * definition. The pro-forma solver computes it; callers rarely set it.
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
  /** Post-money fully-diluted ownership (set by `modelPricedRound`). */
  postMoneyOwnership?: Decimal;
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
  /** New money by investor; newMoney = sum of amounts. */
  investments: readonly RoundInvestment[];
  /** Pre-round fully-diluted shares excluding convertibles and the unallocated pool. */
  existingSharesAndGrants: bigint;
  /**
   * Optional per-holder breakdown of `existingSharesAndGrants` (issued +
   * options + warrants). When given, the result includes `postRoundTable`.
   * Must sum to `existingSharesAndGrants`.
   */
  existingHoldings?: ReadonlyArray<{ stakeholderId: string; shares: bigint }>;
  /** Unallocated pool before the round. */
  existingAvailablePool: bigint;
  /**
   * Target unallocated pool as a fraction of the post-money FD capitalization.
   * The increase is created pre-money ("option pool shuffle"), diluting only
   * existing holders. Omit to keep the current pool.
   */
  targetPoolPct?: Decimal | null;
  convertibles: readonly ConvertibleInstrument[];
  /** Price rounding (decimal places). Default: ≥4 places and ≥4 significant digits, rounded down. */
  priceScale?: number;
}

export interface PostRoundTableRow {
  /** Stakeholder id, or POOL_KEY for the unallocated pool. */
  holderId: string;
  shares: bigint;
  /** Post-money FD ownership; rows sum to exactly 1. */
  ownership: Decimal;
}

export interface ProFormaRoundResult {
  pricePerShare: Decimal;
  preMoneyFullyDilutedShares: bigint;
  poolIncrease: bigint;
  postMoneyAvailablePool: bigint;
  conversions: ConversionResult[];
  newInvestorShares: Array<{
    stakeholderId: string;
    shares: bigint;
    amount: Decimal;
  }>;
  postMoneyFullyDilutedShares: bigint;
  postMoneyValuation: Decimal;
  /** Present when `existingHoldings` was given. */
  postRoundTable?: PostRoundTableRow[];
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
  /** Template code, e.g. "POST_MONEY_SAFE", "BR_MUTUO_CONVERSIVEL". Referenced by Safe/ConvertibleNote.instrumentTemplateCode. */
  code: string;
  name: string;
  /** Ledger security kind the instrument is recorded as. */
  kind: SecurityKind;
  /** Conversion formula used by the engine. */
  method: ConversionMethod;
  enabled: boolean;
  /** Default terms pre-filled in forms (decimal strings; rates as fractions). */
  defaults?: {
    valuationCap?: string;
    discountRate?: string;
    interestRate?: string;
    interestMethod?: "SIMPLE" | "COMPOUND";
    termMonths?: number;
    proRata?: boolean;
  };
}
