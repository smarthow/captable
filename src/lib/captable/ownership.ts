import { Decimal } from "./decimal";
import type {
  BuildCapTableOptions,
  CapTable,
  CapTableRow,
  PositionsSnapshot,
} from "./types";

export const POOL_KEY = "__available_pool__";

/**
 * Split 1 across holders proportionally to `holdings`, rounded to `scale`
 * decimal places with the largest-remainder (Hamilton) method so the parts
 * sum to exactly 1. Ties are broken by key for determinism. If every holding
 * is zero, everyone gets 0.
 */
export function ownershipFractions(
  holdings: ReadonlyMap<string, bigint>,
  scale = 10,
): Map<string, Decimal> {
  if (!Number.isInteger(scale) || scale < 0 || scale > 30) {
    throw new RangeError("scale must be an integer between 0 and 30");
  }
  const result = new Map<string, Decimal>();
  let total = 0n;
  for (const [key, q] of holdings) {
    if (q < 0n) throw new RangeError(`negative holding for ${key}`);
    total += q;
  }
  if (total === 0n) {
    for (const key of holdings.keys()) result.set(key, new Decimal(0));
    return result;
  }

  const units = 10n ** BigInt(scale);
  const parts = [...holdings].map(([key, q]) => {
    const scaled = q * units;
    return { key, floor: scaled / total, remainder: scaled % total };
  });

  let deficit = units - parts.reduce((s, p) => s + p.floor, 0n);
  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder
      ? a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : 0
      : a.remainder > b.remainder
        ? -1
        : 1,
  );
  for (const p of byRemainder) {
    if (deficit === 0n) break;
    p.floor += 1n;
    deficit -= 1n;
  }

  const divisor = new Decimal(units.toString());
  for (const p of parts) {
    result.set(p.key, new Decimal(p.floor.toString()).div(divisor));
  }
  return result;
}

/**
 * Outstanding view: issued shares only.
 * Fully-diluted view: issued shares + outstanding options and warrants +
 * unallocated pool + convertibles as-converted (from `options.conversions`).
 * Ownership fractions (rows plus pool) sum to exactly 1.
 */
export function buildCapTable(
  snapshot: PositionsSnapshot,
  options: BuildCapTableOptions,
): CapTable {
  const fd = options.view === "FULLY_DILUTED";
  const rows = new Map<string, CapTableRow>();
  const rowFor = (stakeholderId: string): CapTableRow => {
    let row = rows.get(stakeholderId);
    if (!row) {
      row = {
        stakeholderId,
        sharesByClass: {},
        options: 0n,
        warrants: 0n,
        convertiblesAsConverted: 0n,
        total: 0n,
        ownership: new Decimal(0),
        invested:
          snapshot.investedByStakeholder[stakeholderId] ?? new Decimal(0),
        investedByCurrency: {
          ...(snapshot.investedByStakeholderByCurrency?.[stakeholderId] ?? {}),
        },
      };
      rows.set(stakeholderId, row);
    }
    return row;
  };

  for (const p of snapshot.positions) {
    if (p.quantity === 0n) continue;
    const row = rowFor(p.stakeholderId);
    if (p.kind === "SHARE") {
      const cls = p.shareClassId ?? "unclassified";
      row.sharesByClass[cls] = (row.sharesByClass[cls] ?? 0n) + p.quantity;
    } else if (p.kind === "OPTION") {
      row.options += p.quantity;
    } else if (p.kind === "WARRANT") {
      row.warrants += p.quantity;
    }
  }

  const assumptions: string[] = [];
  if (fd) {
    for (const c of options.conversions ?? []) {
      rowFor(c.stakeholderId).convertiblesAsConverted += c.shares;
      for (const a of c.assumptions)
        if (!assumptions.includes(a)) assumptions.push(a);
    }
  }

  for (const row of rows.values()) {
    const shares = Object.values(row.sharesByClass).reduce((s, q) => s + q, 0n);
    row.total = fd
      ? shares + row.options + row.warrants + row.convertiblesAsConverted
      : shares;
  }

  const availablePool = fd
    ? snapshot.pools.reduce(
        (s, p) => s + (p.available > 0n ? p.available : 0n),
        0n,
      )
    : 0n;
  if (fd && availablePool > 0n) {
    assumptions.push(`Includes ${availablePool} unallocated pool shares.`);
  }

  const holdings = new Map<string, bigint>();
  for (const row of rows.values()) holdings.set(row.stakeholderId, row.total);
  if (fd) holdings.set(POOL_KEY, availablePool);
  const fractions = ownershipFractions(holdings, options.ownershipScale ?? 10);
  for (const row of rows.values()) {
    row.ownership = fractions.get(row.stakeholderId) ?? new Decimal(0);
  }

  const total = [...holdings.values()].reduce((s, q) => s + q, 0n);
  const outRows = [...rows.values()]
    .filter((r) => r.total > 0n || r.options > 0n || r.warrants > 0n)
    .sort((a, b) =>
      a.total === b.total
        ? a.stakeholderId < b.stakeholderId
          ? -1
          : 1
        : a.total > b.total
          ? -1
          : 1,
    );

  // All cash paid for share issuances as of the date, including holders who
  // have since fully exited (so it can exceed the sum of rows[].invested).
  const totalInvested = Object.values(snapshot.investedByStakeholder).reduce(
    (sum, v) => sum.plus(v),
    new Decimal(0),
  );
  const investedByCurrency: Record<string, Decimal> = {};
  for (const byCurrency of Object.values(
    snapshot.investedByStakeholderByCurrency ?? {},
  )) {
    for (const [currency, amount] of Object.entries(byCurrency)) {
      investedByCurrency[currency] = (
        investedByCurrency[currency] ?? new Decimal(0)
      ).plus(amount);
    }
  }

  return {
    view: options.view,
    asOf: snapshot.asOf,
    rows: outRows,
    availablePool,
    availablePoolOwnership: fd
      ? fractions.get(POOL_KEY) ?? new Decimal(0)
      : new Decimal(0),
    total,
    totalInvested,
    functionalCurrency: snapshot.functionalCurrency ?? null,
    investedByCurrency,
    investedInOtherCurrencies: snapshot.investedInOtherCurrencies ?? false,
    assumptions,
  };
}
