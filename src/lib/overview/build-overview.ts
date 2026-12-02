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
  ownershipFractions,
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
  /** Unique key (stakeholder id, share class id or one of the *_KEY ids). */
  key: string;
  label: string;
  /** Percentage with two decimals, e.g. "12.50". */
  percent: DecimalString;
};

export type OverviewSummaryRow = {
  /** Share class id or one of the *_KEY ids. */
  id: string;
  name: string;
  /** Null for rows without an authorized limit (convertibles, unclassified). */
  authorized: ShareCount | null;
  /** Fully-diluted shares attributed to the row. */
  diluted: ShareCount;
  /** Engine `ownershipFractions` over all rows: sums to exactly 1. */
  ownership: FractionString;
  /** Cash raised by the row; null when the row does not raise cash. */
  raised: Money | null;
};

export type OverviewModel = {
  asOf: string;
  currency: string;
  locale: string;
  /**
   * Equity cash invested plus outstanding convertible principal, when both
   * are in the functional currency (otherwise equity only; see breakdown).
   */
  amountRaised: Money;
  raisedBreakdown: {
    /** Engine `totalInvested`: cash paid for share issuances. */
    equity: Money;
    /** Principal of SAFEs / notes still outstanding (not yet converted). */
    convertibles: Money;
    /** False when convertibles are in another currency and not summed. */
    convertiblesIncluded: boolean;
  };
  fullyDilutedShares: ShareCount;
  stakeholderCount: number;
  ownershipByStakeholder: OverviewSlice[];
  ownershipByShareClass: OverviewSlice[];
  summary: OverviewSummaryRow[];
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
export const WARRANTS_KEY = "__warrants__";
export const CONVERTIBLES_KEY = "__convertibles__";
export const UNCLASSIFIED_KEY = "__unclassified__";
export const OTHERS_KEY = "__others__";
export const POOL_SLICE_KEY = "__pool__";

const ZERO = new Decimal(0);

/** Fraction ("0.125") → percentage with two decimals ("12.50"). */
export const fractionToPercent = (fraction: string): string =>
  toDecimal(fraction).times(100).toFixed(2);

/**
 * Cash raised per share class as of `asOf`: the `amount` of effective SHARE
 * ISSUANCE rows, the same rule the engine uses for `invested`. Rows without
 * a share class are reported under `UNCLASSIFIED_KEY`.
 */
export const raisedByShareClass = (
  ledger: readonly LedgerEntry[],
  asOf: Date,
): Map<string, Decimal> => {
  const totals = new Map<string, Decimal>();
  for (const e of effectiveEntries(ledger, asOf)) {
    if (e.type !== "ISSUANCE" || e.kind !== "SHARE" || !e.amount) continue;
    const key = e.shareClassId ?? UNCLASSIFIED_KEY;
    totals.set(key, (totals.get(key) ?? ZERO).plus(toDecimal(e.amount)));
  }
  return totals;
};

const endOfDayUtc = (isoDate: string) => new Date(`${isoDate}T23:59:59.999Z`);

type RowDraft = {
  id: string;
  name: string;
  authorized: bigint | null;
  diluted: bigint;
  raised: Decimal | null;
  raisedCurrency?: string;
  /** Rows that always show (even with zero shares), e.g. share classes. */
  keep: boolean;
};

export const buildOverview = ({
  view,
  ledger,
  planReserved,
  stakeholderCount,
  maxStakeholderSlices = 6,
}: BuildOverviewInput): OverviewModel => {
  const { currency } = view;
  const money = (amount: Decimal, ccy = currency): Money => ({
    amount: amount.toString(),
    currency: ccy,
  });
  const total = BigInt(view.totals.total);
  const raised = raisedByShareClass(ledger, endOfDayUtc(view.asOf));

  // --- Summary rows: share classes, stock plan, warrants, convertibles, unclassified.
  const knownClassIds = new Set(view.shareClasses.map((c) => c.id));
  const drafts: RowDraft[] = view.shareClasses.map((klass) => ({
    id: klass.id,
    name: klass.name,
    authorized: BigInt(klass.authorized),
    diluted: BigInt(view.totals.sharesByClass[klass.id] ?? "0"),
    raised: raised.get(klass.id) ?? ZERO,
    keep: true,
  }));

  const poolAvailable = view.pool ? BigInt(view.pool.available) : 0n;
  const stockPlan = BigInt(view.totals.options) + poolAvailable;
  if (stockPlan > 0n || planReserved > 0n) {
    drafts.push({
      id: STOCK_PLAN_KEY,
      name: "Stock plan",
      authorized: planReserved,
      diluted: stockPlan,
      raised: null,
      keep: true,
    });
  }

  const warrants = BigInt(view.totals.warrants);
  if (warrants > 0n) {
    drafts.push({
      id: WARRANTS_KEY,
      name: "Warrants",
      authorized: null,
      diluted: warrants,
      raised: null,
      keep: false,
    });
  }

  const convertibleShares = BigInt(view.totals.convertibles);
  const convertiblePrincipal = view.convertibles.totals.principal;
  const principal = toDecimal(convertiblePrincipal.amount);
  if (convertibleShares > 0n || principal.gt(0)) {
    drafts.push({
      id: CONVERTIBLES_KEY,
      name: "Convertibles (as converted)",
      authorized: null,
      diluted: convertibleShares,
      raised: principal,
      raisedCurrency: convertiblePrincipal.currency,
      keep: true,
    });
  }

  // Shares in classes the view does not list, and any residual the rows
  // above do not explain, are shown rather than silently dropped.
  let unclassifiedShares = 0n;
  for (const [classId, qty] of Object.entries(view.totals.sharesByClass)) {
    if (!knownClassIds.has(classId)) unclassifiedShares += BigInt(qty);
  }
  const explained =
    drafts.reduce((sum, row) => sum + row.diluted, 0n) + unclassifiedShares;
  if (total > explained) unclassifiedShares += total - explained;

  let unclassifiedRaised = ZERO;
  for (const [classId, amount] of raised) {
    if (!knownClassIds.has(classId)) {
      unclassifiedRaised = unclassifiedRaised.plus(amount);
    }
  }
  if (unclassifiedShares > 0n || unclassifiedRaised.gt(0)) {
    drafts.push({
      id: UNCLASSIFIED_KEY,
      name: "Unclassified",
      authorized: null,
      diluted: unclassifiedShares,
      raised: unclassifiedRaised,
      keep: true,
    });
  }

  // Exact ownership over the rows (largest-remainder, sums to exactly 1).
  const fractions = ownershipFractions(
    new Map(drafts.map((row) => [row.id, row.diluted])),
  );
  const fractionOf = (id: string) => (fractions.get(id) ?? ZERO).toString();

  const summary: OverviewSummaryRow[] = drafts
    .filter((row) => row.keep || row.diluted > 0n)
    .map((row) => ({
      id: row.id,
      name: row.name,
      authorized: row.authorized === null ? null : row.authorized.toString(),
      diluted: row.diluted.toString(),
      ownership: fractionOf(row.id),
      raised:
        row.raised === null ? null : money(row.raised, row.raisedCurrency),
    }));

  const ownershipByShareClass: OverviewSlice[] = summary
    .filter((row) => BigInt(row.diluted) > 0n)
    .map((row) => ({
      key: row.id,
      label: row.name,
      percent: fractionToPercent(row.ownership),
    }));

  // --- Ownership by stakeholder: largest holders, the long tail, the pool.
  const holders = [...view.rows].sort((a, b) => {
    const diff = BigInt(b.total) - BigInt(a.total);
    return diff === 0n ? a.name.localeCompare(b.name) : diff > 0n ? 1 : -1;
  });
  const ownershipByStakeholder: OverviewSlice[] = holders
    .slice(0, maxStakeholderSlices)
    .filter((row) => BigInt(row.total) > 0n)
    .map((row) => ({
      key: row.stakeholderId,
      label: row.name,
      percent: fractionToPercent(row.ownership),
    }));
  const tailOwnership = holders
    .slice(maxStakeholderSlices)
    .reduce((sum, row) => sum.plus(toDecimal(row.ownership)), ZERO);
  if (tailOwnership.gt(0)) {
    ownershipByStakeholder.push({
      key: OTHERS_KEY,
      label: "Others",
      percent: fractionToPercent(tailOwnership.toString()),
    });
  }
  if (view.pool && poolAvailable > 0n) {
    ownershipByStakeholder.push({
      key: POOL_SLICE_KEY,
      label: "Available option pool",
      percent: fractionToPercent(view.pool.ownership),
    });
  }

  // --- Amount raised: equity cash + outstanding convertible principal.
  const equity = view.totals.invested ?? money(ZERO);
  const convertiblesIncluded =
    convertiblePrincipal.currency === equity.currency;
  const amountRaised = convertiblesIncluded
    ? money(toDecimal(equity.amount).plus(principal), equity.currency)
    : equity;

  return {
    asOf: view.asOf,
    currency,
    locale: view.locale,
    amountRaised,
    raisedBreakdown: {
      equity,
      convertibles: convertiblePrincipal,
      convertiblesIncluded,
    },
    fullyDilutedShares: total.toString(),
    stakeholderCount,
    ownershipByStakeholder,
    ownershipByShareClass,
    summary,
    isEmpty: view.isEmpty,
  };
};
