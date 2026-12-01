import type { LedgerEntry } from "./types";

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

/**
 * Entries that are effective as of `asOf` (POSTED, effectiveDate <= asOf),
 * with reversal pairs removed once both are effective, in replay order
 * (effectiveDate, then sequence).
 */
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
