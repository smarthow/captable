/**
 * Unvested units still held on a lot. Units removed from the lot by
 * cancellations and repurchases are assumed to come out of the unvested
 * portion first (forfeiture/repurchase on termination), so what remains
 * unvested is never more than what is still outstanding.
 */
export function unvestedOutstanding(input: {
  originalQuantity: bigint;
  vested: bigint;
  /** Units removed by cancellation/repurchase so far. */
  removed: bigint;
  outstanding: bigint;
}) {
  const unvested = input.originalQuantity - input.vested - input.removed;
  if (unvested <= 0n) return 0n;
  return unvested > input.outstanding ? input.outstanding : unvested;
}
