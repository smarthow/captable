import { Prisma } from "@prisma/client";
import { describe, expect, test } from "vitest";
import { superjson } from "../superjson";
import { Decimal, isDecimalLike, toDecimal, toDecimalOrNull } from "./decimal";

describe("toDecimal", () => {
  test("from Prisma.Decimal keeps full precision", () => {
    const d = toDecimal(new Prisma.Decimal("0.000010000000000001"));
    expect(d).toBeInstanceOf(Decimal);
    expect(d.toString()).toBe("0.000010000000000001");
  });

  test("from number uses shortest representation", () => {
    expect(toDecimal(0.1).toString()).toBe("0.1");
  });

  test("returns the same instance for engine decimals", () => {
    const d = new Decimal("1.5");
    expect(toDecimal(d)).toBe(d);
  });

  test("re-wraps Prisma decimals so math uses engine precision", () => {
    const p = new Prisma.Decimal("1");
    const d = toDecimal(p);
    expect(d).not.toBe(p);
    expect(d.constructor).toBe(Decimal);
    expect(d.div(3).toString()).toBe(`0.${"3".repeat(50)}`);
  });

  test("engine precision is 50 significant digits", () => {
    expect(new Decimal(1).div(3).toString()).toBe(`0.${"3".repeat(50)}`);
  });

  test("null-safe variant", () => {
    expect(toDecimalOrNull(null)).toBeNull();
    expect(toDecimalOrNull(undefined)).toBeNull();
    expect(toDecimalOrNull("2")?.toString()).toBe("2");
  });
});

describe("isDecimalLike", () => {
  test("detects engine and Prisma decimals", () => {
    expect(isDecimalLike(new Decimal(1))).toBe(true);
    expect(isDecimalLike(new Prisma.Decimal(1))).toBe(true);
  });

  test("rejects other values", () => {
    for (const v of [null, undefined, 1, "1", {}, { d: [], e: 0, s: 1 }, 1n]) {
      expect(isDecimalLike(v)).toBe(false);
    }
  });
});

describe("superjson Decimal transport", () => {
  test("Prisma.Decimal round-trips as Decimal without loss", () => {
    const payload = {
      price: new Prisma.Decimal("1234567890.123456789012345678"),
      nested: [{ fx: new Decimal("5.4321") }],
      shares: 10_000_000_000n,
    };
    const out = superjson.parse<typeof payload>(superjson.stringify(payload));
    expect(out.price).toBeInstanceOf(Decimal);
    expect(out.price.toString()).toBe("1234567890.123456789012345678");
    expect(out.nested[0]?.fx.toString()).toBe("5.4321");
    expect(out.shares).toBe(10_000_000_000n);
  });
});
