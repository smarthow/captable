/**
 * Pure cap table engine — public API (see CONTRACT.md).
 *
 * The cap table is a projection of the append-only `SecurityTransaction`
 * ledger as of a date. Everything here is deterministic and side-effect free,
 * so the same code powers the UI, the REST API, reports and the MCP server.
 * Never compute cap table figures inside React components; call these.
 */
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
export { outstandingPrincipal, positionsAsOf } from "./positions";
export { POOL_KEY, buildCapTable, ownershipFractions } from "./ownership";
export {
  conversionAmount,
  conversionPrice,
  convertInstrument,
  normalizeInstrument,
  resolveMfnTerms,
} from "./conversion";
export { modelPricedRound } from "./pro-forma";
export { availableAuthorized, checkAuthorizedShares } from "./authorized";
export { type ShareClassInput, shareClassStatesAsOf } from "./share-classes";

export * from "./vesting";
