/**
 * Pure cap table engine — public API.
 *
 * The cap table is a projection of the append-only `SecurityTransaction`
 * ledger as of a date. Everything here is deterministic and side-effect free,
 * so the same code powers the UI, the REST API, reports and the MCP server.
 * Never compute cap table figures inside React components; call these.
 *
 * Contract landed in PR "contract"; implementations land in PR "engine".
 */
import type { Decimal } from "decimal.js";
import type {
  AuthorizedSharesCheckInput,
  JurisdictionPack,
  ValidationIssue,
} from "../jurisdictions/types";
import type {
  BuildCapTableOptions,
  CapTable,
  ConversionContext,
  ConversionResult,
  ConvertibleInstrument,
  EquityPlanInput,
  InterestTerms,
  LedgerEntry,
  PositionsSnapshot,
  ProFormaRoundInput,
  ProFormaRoundResult,
} from "./types";

export * from "./types";

export class EngineNotImplementedError extends Error {
  constructor(fn: string) {
    super(`captable engine: ${fn} is not implemented yet`);
    this.name = "EngineNotImplementedError";
  }
}

/**
 * Replay POSTED ledger entries with `effectiveDate <= asOf` (ordered by
 * effectiveDate, then sequence) into holder positions and pool state.
 * Reversed entries and their reversals cancel out.
 */
export function positionsAsOf(
  _ledger: readonly LedgerEntry[],
  _asOf: Date,
  _options?: { equityPlans?: readonly EquityPlanInput[] },
): PositionsSnapshot {
  throw new EngineNotImplementedError("positionsAsOf");
}

/**
 * Outstanding view: issued shares only.
 * Fully-diluted view: issued + outstanding options/warrants + unallocated pool
 * + convertibles as-converted. Ownership fractions sum to exactly 1.
 */
export function buildCapTable(
  _snapshot: PositionsSnapshot,
  _options: BuildCapTableOptions,
): CapTable {
  throw new EngineNotImplementedError("buildCapTable");
}

/**
 * Split 1 across holders proportionally to `holdings`, rounded to `scale`
 * decimal places with the largest-remainder method so the sum is exactly 1.
 */
export function ownershipFractions(
  _holdings: ReadonlyMap<string, bigint>,
  _scale?: number,
): Map<string, Decimal> {
  throw new EngineNotImplementedError("ownershipFractions");
}

/** Interest accrued on `principal` between two dates (ACT/365). */
export function accruedInterest(
  _principal: Decimal,
  _terms: InterestTerms,
  _from: Date,
  _to: Date,
): Decimal {
  throw new EngineNotImplementedError("accruedInterest");
}

/**
 * Convert one instrument at an equity financing using its template's method
 * (post-money SAFE, pre-money SAFE, convertible note, MFN). The holder gets
 * the better (lower) of cap price and discount price.
 */
export function convertInstrument(
  _instrument: ConvertibleInstrument,
  _context: ConversionContext,
): ConversionResult {
  throw new EngineNotImplementedError("convertInstrument");
}

/**
 * Model a priced round: option pool shuffle (pre-money), conversion of all
 * convertibles, price per share, new investor shares and post-money FD.
 * Pure — saving a scenario is the caller's job (FundingRound status SCENARIO).
 */
export function modelPricedRound(
  _input: ProFormaRoundInput,
): ProFormaRoundResult {
  throw new EngineNotImplementedError("modelPricedRound");
}

/**
 * Core authorized-shares check (issued + reserved + proposed <= authorized per
 * class), then delegated to the pack hook, which may adjust or add issues.
 */
export function checkAuthorizedShares(
  _input: AuthorizedSharesCheckInput,
  _pack?: Pick<JurisdictionPack, "checkAuthorizedShares">,
): ValidationIssue[] {
  throw new EngineNotImplementedError("checkAuthorizedShares");
}
