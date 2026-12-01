import DecimalJs from "decimal.js";

/**
 * decimal.js configured for financial math: 50 significant digits and
 * half-up rounding, so intermediate results (interest, conversion prices)
 * never lose precision before an explicit, documented rounding step.
 */
export const Decimal = DecimalJs.clone({
  precision: 50,
  rounding: DecimalJs.ROUND_HALF_UP,
  toExpNeg: -30,
  toExpPos: 40,
});
export type Decimal = DecimalJs;

/** Anything that stringifies to a decimal number (Prisma.Decimal, decimal.js, string, number). */
export type DecimalLike = DecimalJs | string | number | { toString(): string };

/**
 * Detects decimal.js instances, including Prisma's bundled copy and other
 * clones (different classes, so `instanceof` alone is not enough).
 */
export function isDecimalLike(value: unknown): value is DecimalJs {
  if (DecimalJs.isDecimal(value)) return true;
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.d) &&
    typeof v.e === "number" &&
    typeof v.s === "number" &&
    typeof v.toFixed === "function"
  );
}

/** Convert to the engine's Decimal. Numbers go through their shortest string form. */
export function toDecimal(value: DecimalLike): DecimalJs {
  if (value instanceof Decimal) return value;
  return new Decimal(typeof value === "number" ? value : value.toString());
}

export function toDecimalOrNull(
  value: DecimalLike | null | undefined,
): DecimalJs | null {
  return value === null || value === undefined ? null : toDecimal(value);
}

export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);

/** floor(value) as bigint; value must be finite. */
export function floorToBigInt(value: DecimalJs): bigint {
  return BigInt(value.toDecimalPlaces(0, DecimalJs.ROUND_FLOOR).toFixed(0));
}

export function bigintToDecimal(value: bigint): DecimalJs {
  return new Decimal(value.toString());
}
