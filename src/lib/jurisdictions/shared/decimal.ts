/**
 * Single import point for Decimal in jurisdiction rules. Prisma's Decimal is
 * decimal.js; once the engine contract lands this re-exports `decimal.js`.
 */
import { Prisma } from "@prisma/client";

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;
