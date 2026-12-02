import type { ShareClassState } from "../jurisdictions/types";
import type { Decimal } from "./decimal";
import type { PositionsSnapshot } from "./types";

export interface ShareClassInput {
  id: string;
  name: string;
  kind: "COMMON" | "PREFERRED";
  authorizedShares: bigint;
  parValue: Decimal;
}

/**
 * Per-class authorized / issued / reserved as of the snapshot date, the input
 * for `checkAuthorizedShares` and pack contexts.
 *  - issued: outstanding SHARE positions in the class.
 *  - reserved: for each equity plan in the class, outstanding grants plus the
 *    available pool (never negative).
 */
export function shareClassStatesAsOf(
  snapshot: PositionsSnapshot,
  classes: readonly ShareClassInput[],
): ShareClassState[] {
  const issued = new Map<string, bigint>();
  for (const p of snapshot.positions) {
    if (p.kind !== "SHARE" || !p.shareClassId) continue;
    issued.set(p.shareClassId, (issued.get(p.shareClassId) ?? 0n) + p.quantity);
  }
  const reserved = new Map<string, bigint>();
  for (const pool of snapshot.pools) {
    const available = pool.available > 0n ? pool.available : 0n;
    reserved.set(
      pool.shareClassId,
      (reserved.get(pool.shareClassId) ?? 0n) + pool.granted + available,
    );
  }
  return classes.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    authorizedShares: c.authorizedShares,
    parValue: c.parValue,
    issued: issued.get(c.id) ?? 0n,
    reserved: reserved.get(c.id) ?? 0n,
  }));
}
