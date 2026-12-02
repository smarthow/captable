import type { LedgerFilter } from "./schemas";
import type { TransactionType } from "./types";

/**
 * UI filter state (form-friendly strings) and its mapping to the API filter.
 * `security` encodes the chosen instrument as `class:<id>` or `plan:<id>`.
 */
export interface LedgerFilterState {
  types: TransactionType[];
  security: string;
  stakeholderId: string;
  /** yyyy-mm-dd */
  from: string;
  /** yyyy-mm-dd */
  to: string;
}

export const EMPTY_LEDGER_FILTER: LedgerFilterState = {
  types: [],
  security: "",
  stakeholderId: "",
  from: "",
  to: "",
};

const parseDay = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

export function toLedgerFilter(state: LedgerFilterState): LedgerFilter {
  const filter: LedgerFilter = {};
  if (state.types.length) filter.types = [...state.types];
  if (state.security.startsWith("class:")) {
    filter.shareClassId = state.security.slice("class:".length);
  } else if (state.security.startsWith("plan:")) {
    filter.equityPlanId = state.security.slice("plan:".length);
  }
  if (state.stakeholderId) filter.stakeholderId = state.stakeholderId;
  let from = parseDay(state.from);
  let to = parseDay(state.to);
  // A typed range can be inverted despite the pickers' min/max; swap it
  // rather than letting the server reject the whole query.
  if (from && to && from > to) [from, to] = [to, from];
  if (from) filter.from = from;
  if (to) filter.to = to;
  return filter;
}

export function countActiveFilters(state: LedgerFilterState) {
  return (
    (state.types.length ? 1 : 0) +
    (state.security ? 1 : 0) +
    (state.stakeholderId ? 1 : 0) +
    (state.from || state.to ? 1 : 0)
  );
}
