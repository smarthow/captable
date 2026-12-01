import { Prisma } from "@prisma/client";

/**
 * The engine's Decimal: Prisma's bundled decimal.js (full API, incl. exp/ln),
 * configured for financial math — 50 significant digits and half-up rounding,
 * so intermediate results never lose precision before an explicit, documented
 * rounding step. `clone()` shares decimal.js' prototype, so values read from
 * Prisma are `instanceof Decimal` too.
 *
 * Every engine module (and engine extensions) imports Decimal ONLY from here.
 */
export const Decimal = Prisma.Decimal.clone({
  precision: 50,
  rounding: Prisma.Decimal.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 40,
});
export type Decimal = Prisma.Decimal;

/** Anything that stringifies to a decimal number (Decimal, string, number). */
export type DecimalLike = Decimal | string | number | { toString(): string };

/**
 * Detects decimal.js instances, including ones from other decimal.js copies
 * (different classes, so `instanceof` alone is not enough).
 */
export function isDecimalLike(value: unknown): value is Decimal {
  if (Prisma.Decimal.isDecimal(value)) return true;
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.d) &&
    typeof v.e === "number" &&
    typeof v.s === "number" &&
    typeof v.toFixed === "function"
  );
}

/**
 * Convert to the engine's Decimal (50-digit precision). decimal.js takes its
 * precision from `value.constructor`, so values built by another constructor
 * (e.g. read from Prisma) are re-wrapped. Numbers go through their shortest
 * string form.
 */
export function toDecimal(value: DecimalLike): Decimal {
  if (value instanceof Decimal && value.constructor === Decimal) return value;
  return new Decimal(typeof value === "number" ? value : value.toString());
}

export function toDecimalOrNull(
  value: DecimalLike | null | undefined,
): Decimal | null {
  return value === null || value === undefined ? null : toDecimal(value);
}

export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);

/** floor(value) as bigint; value must be finite. */
export function floorToBigInt(value: Decimal): bigint {
  return BigInt(value.toDecimalPlaces(0, Decimal.ROUND_FLOOR).toFixed(0));
}

export function bigintToDecimal(value: bigint): Decimal {
  return new Decimal(value.toString());
}
