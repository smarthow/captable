import { describe, expect, it } from "vitest";
import { canonicalJson, requestHash } from "../idempotency";

describe("idempotency hashing", () => {
  it("is independent of key order and ignores undefined", () => {
    expect(
      canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } }),
    ).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}');
    expect(requestHash("t", { a: 1, b: 2 })).toBe(
      requestHash("t", { b: 2, a: 1 }),
    );
  });

  it("excludes the key itself and includes the tool name", () => {
    expect(requestHash("t", { a: 1, idempotencyKey: "k1" })).toBe(
      requestHash("t", { a: 1, idempotencyKey: "k2" }),
    );
    expect(requestHash("t", { a: 1 })).not.toBe(requestHash("u", { a: 1 }));
    expect(requestHash("t", { a: 1 })).not.toBe(requestHash("t", { a: 2 }));
  });
});
