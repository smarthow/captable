import { Decimal } from "./decimal";
import type { LedgerEntry } from "./types";

let seq = 0n;

/** Build a POSTED ledger entry with sensible defaults (test helper). */
export function entry(
  partial: Partial<LedgerEntry> & Pick<LedgerEntry, "type" | "kind">,
): LedgerEntry {
  seq += 1n;
  return {
    id: `tx_${seq}`,
    sequence: seq,
    status: "POSTED",
    effectiveDate: new Date("2025-01-01T00:00:00Z"),
    quantity: 0n,
    currency: "USD",
    ...partial,
  };
}

export const d = (v: string | number) => new Decimal(v);
export const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Deterministic PRNG (mulberry32) for property tests. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const randInt = (r: () => number, min: number, max: number) =>
  Math.floor(r() * (max - min + 1)) + min;
