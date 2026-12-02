import superjson from "superjson";
import { Decimal, isDecimalLike } from "./captable/decimal";

/**
 * Serialize Decimal values (Prisma.Decimal / engine Decimal) as exact strings
 * over the wire and revive them as the engine `Decimal`. Without this,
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
