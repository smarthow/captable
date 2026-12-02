import type { DecimalLike } from "@/lib/captable/decimal";
import { Prisma } from "@prisma/client";

/**
 * Rates are stored and computed as fractions (8% = 0.08), like the engine.
 * Users enter and read percentages. These are the only two conversion points.
 */
export function percentToFraction(percent: string): Prisma.Decimal {
  return new Prisma.Decimal(percent).div(100);
}

export function fractionToPercent(fraction: DecimalLike | null): string | null {
  if (fraction === null) return null;
  return new Prisma.Decimal(fraction.toString()).mul(100).toString();
}
