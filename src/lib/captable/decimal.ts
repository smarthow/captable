import { Decimal } from "decimal.js";

export { Decimal };

/** Anything that stringifies to a decimal number (Prisma.Decimal, decimal.js, string, number). */
export type DecimalLike = Decimal | string | number | { toString(): string };

/**
 * Detects decimal.js instances, including Prisma's bundled copy (a different
 * class, so `instanceof` alone is not enough).
 */
export function isDecimalLike(value: unknown): value is Decimal {
  if (Decimal.isDecimal(value)) return true;
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.d) &&
    typeof v.e === "number" &&
    typeof v.s === "number" &&
    typeof v.toFixed === "function"
  );
}

/** Convert to decimal.js. Numbers go through their shortest string form. */
export function toDecimal(value: DecimalLike): Decimal {
  if (value instanceof Decimal) return value;
  return new Decimal(typeof value === "number" ? value : value.toString());
}

export function toDecimalOrNull(
  value: DecimalLike | null | undefined,
): Decimal | null {
  return value === null || value === undefined ? null : toDecimal(value);
}
