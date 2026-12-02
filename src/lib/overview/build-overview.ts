/**
 * Company overview (dashboard home) derived from the cap table view model.
 *
 * Pure: everything is computed from the same engine-backed
 * `CapTableViewModel` the cap table page uses (fully-diluted view), plus the
 * ledger for per-class amounts raised, so the overview can never disagree
 * with the cap table. Shares travel as integer strings, money and fractions
 * as exact decimal strings.
 */
import {
  Decimal,
  type LedgerEntry,
  effectiveEntries,
  toDecimal,
} from "@/lib/captable";
import type {
  CapTableViewModel,
  DecimalString,
  FractionString,
  Money,
  ShareCount,
} from "@/lib/captable-view/types";

export type OverviewSlice = {
  key: string;
  label: string;
  /** Percentage with two decimals, e.g. "12.50". */
  percent: DecimalString;
};

export type OverviewShareClassRow = {
  id: string;
  name: string;
  authorized: ShareCount;
  /** Fully-diluted shares attributed to the class (or the stock plan). */
  diluted: ShareCount;
  ownership: FractionString;
  raised: Money;
};

export type OverviewModel = {
  asOf: string;
  currency: string;
  locale: string;
  amountRaised: Money;
  fullyDilutedShares: ShareCount;
  stakeholderCount: number;
  ownershipByStakeholder: OverviewSlice[];
  ownershipByShareClass: OverviewSlice[];
  summary: OverviewShareClassRow[];
  isEmpty: boolean;
};

export type BuildOverviewInput = {
  /** Fully-diluted cap table view model. */
  view: CapTableViewModel;
  /** Ledger the view was built from (for per-class amounts raised). */
  ledger: readonly LedgerEntry[];
  /** Shares reserved by all equity plans (stock plan "authorized"). */
  planReserved: bigint;
  stakeholderCount: number;
  /** Donut slices before the long tail is grouped into "Others". */
  maxStakeholderSlices?: number;
};

export const STOCK_PLAN_KEY = "__stock_plan__";
export const CONVERTIBLES_KEY = "__convertibles__";
export const OTHERS_KEY = "__others__";
export const POOL_SLICE_KEY = "__pool__";

const ZERO = new Decimal(0);

/** Fraction ("0.125") → percentage with two decimals ("12.50"). */
export const fractionToPercent = (fraction: string): string =>
  toDecimal(fraction).times(100).toFixed(2);

const share = (part: bigint, total: bigint): FractionString =>
  total === 0n
    ? "0"
    : new Decimal(part.toString()).div(total.toString()).toString();

/**
 * Cash raised per share class as of `asOf`: the `amount` of effective SHARE
 * ISSUANCE rows, the same rule the engine uses for `invested`.
 */
export const raisedByShareClass = (
  ledger: readonly LedgerEntry[],
  asOf: Date,
): Map<string, Decimal> => {
  const totals = new Map<string, Decimal>();
  for (const e of effectiveEntries(ledger, asOf)) {
    if (e.type !== "ISSUANCE" || e.kind !== "SHARE" || !e.amount) continue;
    if (!e.shareClassId) continue;
    totals.set(
      e.shareClassId,
      (totals.get(e.shareClassId) ?? ZERO).plus(toDecimal(e.amount)),
    );
  }
  return totals;
};

const endOfDayUtc = (isoDate: string) => new Date(`${isoDate}T23:59:59.999Z`);

export const buildOverview = ({
  view,
  ledger,
  planReserved,
  stakeholderCount,
  maxStakeholderSlices = 6,
}: BuildOverviewInput): OverviewModel => {
  const { currency } = view;
  const total = BigInt(view.totals.total);
  const money = (amount: Decimal): Money => ({
    amount: amount.toString(),
    currency,
  });

  // Ownership by stakeholder: largest holders, the long tail, the pool.
  const rows = [...view.rows].sort((a, b) => {
    const diff = BigInt(b.total) - BigInt(a.total);
    return diff === 0n ? a.name.localeCompare(b.name) : diff > 0n ? 1 : -1;
  });
  const ownershipByStakeholder: OverviewSlice[] = rows
    .slice(0, maxStakeholderSlices)
    .filter((row) => BigInt(row.total) > 0n)
    .map((row) => ({
      key: row.stakeholderId,
      label: row.name,
      percent: fractionToPercent(row.ownership),
    }));

  const tail = rows.slice(maxStakeholderSlices);
  const tailOwnership = tail.reduce(
    (sum, row) => sum.plus(toDecimal(row.ownership)),
    ZERO,
  );
  if (tailOwnership.gt(0)) {
    ownershipByStakeholder.push({
      key: OTHERS_KEY,
      label: "Others",
      percent: fractionToPercent(tailOwnership.toString()),
    });
  }
  if (view.pool && BigInt(view.pool.available) > 0n) {
    ownershipByStakeholder.push({
      key: POOL_SLICE_KEY,
      label: "Available option pool",
      percent: fractionToPercent(view.pool.ownership),
    });
  }

  // Ownership by share class (+ stock plan and as-converted convertibles).
  const options = BigInt(view.totals.options);
  const poolAvailable = view.pool ? BigInt(view.pool.available) : 0n;
  const stockPlanShares = options + poolAvailable;
  const convertibles = BigInt(view.totals.convertibles);

  const asOf = endOfDayUtc(view.asOf);
  const raised = raisedByShareClass(ledger, asOf);

  const summary: OverviewShareClassRow[] = view.shareClasses.map((klass) => {
    const diluted = BigInt(view.totals.sharesByClass[klass.id] ?? "0");
    return {
      id: klass.id,
      name: klass.name,
      authorized: klass.authorized,
      diluted: diluted.toString(),
      ownership: share(diluted, total),
      raised: money(raised.get(klass.id) ?? ZERO),
    };
  });
  if (stockPlanShares > 0n || planReserved > 0n) {
    summary.push({
      id: STOCK_PLAN_KEY,
      name: "Stock plan",
      authorized: planReserved.toString(),
      diluted: stockPlanShares.toString(),
      ownership: share(stockPlanShares, total),
      raised: money(ZERO),
    });
  }

  const ownershipByShareClass: OverviewSlice[] = summary
    .filter((row) => BigInt(row.diluted) > 0n)
    .map((row) => ({
      key: row.id,
      label: row.name,
      percent: fractionToPercent(row.ownership),
    }));
  if (convertibles > 0n) {
    ownershipByShareClass.push({
      key: CONVERTIBLES_KEY,
      label: "Convertibles (as converted)",
      percent: fractionToPercent(share(convertibles, total)),
    });
  }

  return {
    asOf: view.asOf,
    currency,
    locale: view.locale,
    amountRaised: view.totals.invested ?? money(ZERO),
    fullyDilutedShares: total.toString(),
    stakeholderCount,
    ownershipByStakeholder,
    ownershipByShareClass,
    summary,
    isEmpty: view.isEmpty,
  };
};
