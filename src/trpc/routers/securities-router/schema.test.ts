import { describe, expect, test } from "vitest";
import {
  ZodAddOptionMutationSchema,
  ZodAddShareMutationSchema,
} from "./schema";

describe("vesting & cliff duration fields (months)", () => {
  const schemas = [
    ["share", ZodAddShareMutationSchema.pick({ cliffMonths: true, vestingMonths: true })],
    ["option", ZodAddOptionMutationSchema.pick({ cliffMonths: true, vestingMonths: true })],
  ] as const;

  for (const [name, schema] of schemas) {
    test(`${name}: accepts whole months`, () => {
      expect(schema.parse({ cliffMonths: 12, vestingMonths: 48 })).toEqual({
        cliffMonths: 12,
        vestingMonths: 48,
      });
    });

    test(`${name}: coerces numeric strings from form inputs`, () => {
      expect(schema.parse({ cliffMonths: "6", vestingMonths: "36" })).toEqual({
        cliffMonths: 6,
        vestingMonths: 36,
      });
    });

    test(`${name}: rejects negative months`, () => {
      expect(
        schema.safeParse({ cliffMonths: -1, vestingMonths: 48 }).success,
      ).toBe(false);
    });

    test(`${name}: rejects fractional months`, () => {
      expect(
        schema.safeParse({ cliffMonths: 12, vestingMonths: 1.5 }).success,
      ).toBe(false);
    });
  }
});
