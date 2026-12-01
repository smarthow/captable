import { type Decimal, ZERO } from "./decimal";
import type {
  EquityPlanInput,
  LedgerEntry,
  PoolState,
  Position,
  PositionsSnapshot,
  SecurityKind,
} from "./types";

/** The ledger cannot be replayed consistently (e.g. more shares debited than held). */
export class LedgerIntegrityError extends Error {
  constructor(
    message: string,
    public readonly entryId: string,
  ) {
    super(`${message} (ledger entry ${entryId})`);
    this.name = "LedgerIntegrityError";
  }
}

interface MutablePosition extends Omit<Position, "principal"> {
  principal: Decimal | null;
  /** Ordering key for FIFO debits. */
  openedAt: number;
}

interface MutablePool {
  equityPlanId: string;
  shareClassId: string;
  reserved: bigint;
  granted: bigint;
  exercised: bigint;
  retired: bigint;
  returned: bigint;
  cancellationBehavior: "RETURN_TO_POOL" | "RETIRE";
}

const isConvertible = (kind: SecurityKind) =>
  kind === "SAFE" || kind === "CONVERTIBLE_NOTE";

function securityIdOf(e: LedgerEntry): string | null {
  switch (e.kind) {
    case "SHARE":
      return e.shareId ?? (e.investmentId ? `investment:${e.investmentId}` : null);
    case "OPTION":
      return e.optionId ?? null;
    case "SAFE":
      return e.safeId ?? null;
    case "CONVERTIBLE_NOTE":
      return e.convertibleNoteId ?? null;
    case "WARRANT":
      return null;
  }
}

/** Entries that are effective as of `asOf`, with reversed pairs removed, in replay order. */
export function effectiveEntries(
  ledger: readonly LedgerEntry[],
  asOf: Date,
): LedgerEntry[] {
  const cutoff = asOf.getTime();
  const effective = ledger.filter(
    (e) => e.status === "POSTED" && e.effectiveDate.getTime() <= cutoff,
  );
  const ids = new Set(effective.map((e) => e.id));
  const reversed = new Set<string>();
  for (const e of effective) {
    if (e.reversalOfId && ids.has(e.reversalOfId)) reversed.add(e.reversalOfId);
  }
  return effective
    .filter((e) => !e.reversalOfId && !reversed.has(e.id))
    .sort((a, b) => {
      const d = a.effectiveDate.getTime() - b.effectiveDate.getTime();
      if (d !== 0) return d;
      return a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0;
    });
}

/**
 * Replay POSTED ledger entries with `effectiveDate <= asOf` (ordered by
 * effectiveDate, then sequence) into holder positions and pool state.
 * A reversal and the entry it reverses cancel out once both are effective.
 *
 * Throws `LedgerIntegrityError` when the ledger debits more than a holder has.
 */
export function positionsAsOf(
  ledger: readonly LedgerEntry[],
  asOf: Date,
  options: { equityPlans?: readonly EquityPlanInput[] } = {},
): PositionsSnapshot {
  const positions = new Map<string, MutablePosition>();
  const pools = new Map<string, MutablePool>();
  for (const plan of options.equityPlans ?? []) {
    pools.set(plan.id, {
      equityPlanId: plan.id,
      shareClassId: plan.shareClassId,
      reserved: plan.reserved,
      granted: 0n,
      exercised: 0n,
      retired: 0n,
      returned: 0n,
      cancellationBehavior: plan.cancellationBehavior ?? "RETURN_TO_POOL",
    });
  }

  let opened = 0;
  const keyOf = (holder: string, kind: SecurityKind, securityId: string) =>
    `${holder}\u0000${kind}\u0000${securityId}`;

  const classOf = (e: LedgerEntry): string | null => {
    if (e.shareClassId) return e.shareClassId;
    if (e.equityPlanId) return pools.get(e.equityPlanId)?.shareClassId ?? null;
    return null;
  };

  const credit = (
    e: LedgerEntry,
    holder: string,
    quantity: bigint,
    securityId: string,
    principal: Decimal | null,
  ) => {
    const key = keyOf(holder, e.kind, securityId);
    const existing = positions.get(key);
    if (existing) {
      existing.quantity += quantity;
      if (principal) existing.principal = (existing.principal ?? ZERO).plus(principal);
      return;
    }
    positions.set(key, {
      stakeholderId: holder,
      kind: e.kind,
      securityId,
      shareClassId: classOf(e),
      equityPlanId: e.equityPlanId ?? null,
      quantity,
      principal,
      currency: e.currency,
      openedAt: opened++,
    });
  };

  /** Debit `quantity` from a holder: from the named security if given, else FIFO within kind/class. */
  const debit = (e: LedgerEntry, holder: string, quantity: bigint) => {
    const securityId = securityIdOf(e);
    const shareClassId = e.kind === "SHARE" || e.kind === "WARRANT" ? classOf(e) : null;
    const candidates = [...positions.values()]
      .filter(
        (p) =>
          p.stakeholderId === holder &&
          p.kind === e.kind &&
          p.quantity > 0n &&
          (securityId
            ? p.securityId === securityId
            : !shareClassId || p.shareClassId === shareClassId),
      )
      .sort((a, b) => a.openedAt - b.openedAt);

    let remaining = quantity;
    for (const p of candidates) {
      if (remaining === 0n) break;
      const take = p.quantity < remaining ? p.quantity : remaining;
      p.quantity -= take;
      remaining -= take;
    }
    if (remaining > 0n) {
      throw new LedgerIntegrityError(
        `${e.type} of ${quantity} ${e.kind} exceeds holdings of stakeholder ${holder}`,
        e.id,
      );
    }
  };

  const requireHolder = (
    e: LedgerEntry,
    side: "fromStakeholderId" | "toStakeholderId",
  ): string => {
    const holder = e[side];
    if (!holder) {
      throw new LedgerIntegrityError(`${e.type} requires ${side}`, e.id);
    }
    return holder;
  };

  const optionPool = (e: LedgerEntry): MutablePool | undefined =>
    e.equityPlanId ? pools.get(e.equityPlanId) : undefined;

  for (const e of effectiveEntries(ledger, asOf)) {
    switch (e.type) {
      case "ISSUANCE": {
        const holder = requireHolder(e, "toStakeholderId");
        const securityId = securityIdOf(e) ?? `tx:${e.id}`;
        if (isConvertible(e.kind)) {
          credit(e, holder, 0n, securityId, e.amount ?? ZERO);
        } else {
          credit(e, holder, e.quantity, securityId, null);
          if (e.kind === "OPTION") {
            const pool = optionPool(e);
            if (pool) pool.granted += e.quantity;
          }
        }
        break;
      }

      case "TRANSFER": {
        const holder = requireHolder(e, "fromStakeholderId");
        const to = requireHolder(e, "toStakeholderId");
        if (isConvertible(e.kind)) {
          const securityId = securityIdOf(e);
          const from = securityId ? positions.get(keyOf(holder, e.kind, securityId)) : undefined;
          if (!from || !from.principal) {
            throw new LedgerIntegrityError(`TRANSFER of unknown ${e.kind}`, e.id);
          }
          positions.delete(keyOf(holder, e.kind, from.securityId));
          credit(e, to, 0n, from.securityId, from.principal);
        } else {
          debit(e, holder, e.quantity);
          credit(e, to, e.quantity, `tx:${e.id}`, null);
        }
        break;
      }

      case "CANCELLATION":
      case "REPURCHASE":
      case "CONVERSION": {
        const holder = requireHolder(e, "fromStakeholderId");
        if (isConvertible(e.kind)) {
          // Closing a convertible removes it entirely; any resulting shares are
          // a separate ISSUANCE entry linked by parentTransactionId.
          const securityId = securityIdOf(e);
          const key = securityId ? keyOf(holder, e.kind, securityId) : null;
          if (!key || !positions.has(key)) {
            throw new LedgerIntegrityError(`${e.type} of unknown ${e.kind}`, e.id);
          }
          positions.delete(key);
          break;
        }
        debit(e, holder, e.quantity);
        if (e.kind === "OPTION") {
          const pool = optionPool(e);
          if (pool) {
            pool.granted -= e.quantity;
            if (pool.cancellationBehavior === "RETIRE") pool.retired += e.quantity;
          }
        }
        break;
      }

      case "EXERCISE": {
        const holder = requireHolder(e, "fromStakeholderId");
        debit(e, holder, e.quantity);
        const pool = optionPool(e);
        if (pool) {
          pool.granted -= e.quantity;
          pool.exercised += e.quantity;
        }
        break;
      }

      case "RETURN_TO_POOL": {
        const pool = optionPool(e);
        if (!pool) {
          throw new LedgerIntegrityError("RETURN_TO_POOL references an unknown equity plan", e.id);
        }
        pool.returned += e.quantity;
        break;
      }

      case "SPLIT": {
        const num = e.splitNumerator ?? 0n;
        const den = e.splitDenominator ?? 0n;
        if (!e.shareClassId || num <= 0n || den <= 0n) {
          throw new LedgerIntegrityError("SPLIT requires a share class and a positive ratio", e.id);
        }
        // Fractional shares are rounded down per lot (cash in lieu is out of scope).
        const scale = (q: bigint) => (q * num) / den;
        for (const p of positions.values()) {
          if (p.shareClassId === e.shareClassId && !isConvertible(p.kind)) {
            p.quantity = scale(p.quantity);
          }
        }
        for (const pool of pools.values()) {
          if (pool.shareClassId === e.shareClassId) {
            pool.reserved = scale(pool.reserved);
            pool.exercised = scale(pool.exercised);
            pool.retired = scale(pool.retired);
            pool.returned = scale(pool.returned);
            pool.granted = [...positions.values()]
              .filter((p) => p.kind === "OPTION" && p.equityPlanId === pool.equityPlanId)
              .reduce((sum, p) => sum + p.quantity, 0n);
          }
        }
        break;
      }
    }
  }

  const outPositions: Position[] = [...positions.values()]
    .filter((p) => p.quantity > 0n || (p.principal !== null && p.principal.gt(0)))
    .sort((a, b) => a.openedAt - b.openedAt)
    .map(({ openedAt: _openedAt, ...p }) => p);

  const outPools: PoolState[] = [...pools.values()].map((p) => ({
    equityPlanId: p.equityPlanId,
    shareClassId: p.shareClassId,
    reserved: p.reserved,
    granted: p.granted,
    exercised: p.exercised,
    retired: p.retired,
    returned: p.returned,
    available: p.reserved - p.granted - p.exercised - p.retired + p.returned,
  }));

  return { asOf, positions: outPositions, pools: outPools };
}

/** Sum of principal still outstanding, per currency (convertibles only). */
export function outstandingPrincipal(snapshot: PositionsSnapshot): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const p of snapshot.positions) {
    if (p.principal) out.set(p.currency, (out.get(p.currency) ?? ZERO).plus(p.principal));
  }
  return out;
}

