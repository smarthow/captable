import superjson from "superjson";
import { Decimal, isDecimalLike } from "./captable/decimal";

/**
 * Serialize Decimal values (Prisma.Decimal or decimal.js) as strings over the
 * wire and revive them as decimal.js `Decimal` on the other side. Without this,
 * superjson would turn Prisma decimals into plain objects.
 */
superjson.registerCustom<Decimal, string>(
  {
    isApplicable: (v): v is Decimal => isDecimalLike(v),
    serialize: (v) => v.toString(),
    deserialize: (v) => new Decimal(v),
  },
  "decimal",
);

export { superjson };
