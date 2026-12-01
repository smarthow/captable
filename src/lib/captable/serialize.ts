import type { Prisma } from "@prisma/client";
import type { Decimal } from "decimal.js";
import { isDecimalLike } from "./decimal";

type AnyDecimal = Decimal | Prisma.Decimal;

/** `T` with every Decimal replaced by its exact string form. */
export type DecimalsAsStrings<T> = T extends AnyDecimal
  ? string
  : T extends Date | bigint | string | number | boolean | null | undefined
    ? T
    : T extends ReadonlyArray<infer U>
      ? DecimalsAsStrings<U>[]
      : T extends object
        ? { [K in keyof T]: DecimalsAsStrings<T[K]> }
        : T;

/**
 * Deeply replace Decimal values with exact strings. Use at boundaries that
 * cannot carry class instances: React Server Component props and JSON REST
 * responses. (tRPC carries Decimal natively via `@/lib/superjson`.)
 */
export function decimalsToStrings<T>(value: T): DecimalsAsStrings<T> {
  return walk(value) as DecimalsAsStrings<T>;
}

function walk(value: unknown): unknown {
  if (isDecimalLike(value)) return value.toString();
  if (Array.isArray(value)) return value.map(walk);
  if (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = walk(v);
    return out;
  }
  return value;
}
