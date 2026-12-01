import { describe, expect, test } from "vitest";
import {
  ZodAddOptionMutationSchema,
  ZodAddShareMutationSchema,
} from "./schema";

const monthFields = { cliffMonths: true, vestingMonths: true } as const;

const schemas = [
  { name: "share", schema: ZodAddShareMutationSchema.pick(monthFields) },
  { name: "option", schema: ZodAddOptionMutationSchema.pick(monthFields) },
];

describe.each(schemas)("$name vesting & cliff (months)", ({ schema }) => {
  const isValid = (input: unknown) => schema.safeParse(input).success;

  test("accepts whole months", () => {
    const input = { cliffMonths: 12, vestingMonths: 48 };
    expect(schema.parse(input)).toEqual(input);
  });

  test("coerces numeric strings from form inputs", () => {
    const parsed = schema.parse({ cliffMonths: "6", vestingMonths: "36" });
    expect(parsed).toEqual({ cliffMonths: 6, vestingMonths: 36 });
  });

  test("rejects negative months", () => {
    expect(isValid({ cliffMonths: -1, vestingMonths: 48 })).toBe(false);
  });

  test("rejects fractional months", () => {
    expect(isValid({ cliffMonths: 12, vestingMonths: 1.5 })).toBe(false);
  });
});
