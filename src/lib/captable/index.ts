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
import type { Decimal } from "./decimal";
import type {
  BuildCapTableOptions,
  CapTable,
  ConversionContext,
  ConversionResult,
  ConvertibleInstrument,
  EquityPlanInput,
  LedgerEntry,
  PositionsSnapshot,
  ProFormaRoundInput,
  ProFormaRoundResult,
} from "./types";

export * from "./types";
export * from "./interest";
export * from "./convertible-note";
export {
  Decimal,
  type DecimalLike,
  isDecimalLike,
  toDecimal,
  toDecimalOrNull,
} from "./decimal";

export { LedgerIntegrityError, effectiveEntries } from "./ledger";

/** Key used for the unallocated pool in ownership maps and post-round tables. */
export const POOL_KEY = "__available_pool__";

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

/**
 * Convert one instrument at an equity financing using its `method`
 * (post-money SAFE, pre-money SAFE, MFN, note-like). Converts
 * principal + `accruedInterest` (supplied by the caller). The holder gets the
 * lower of the cap price and the discount price; shares are rounded down.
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

export { availableAuthorized, checkAuthorizedShares } from "./authorized";
