import { describe, expect, it } from "vitest";
import { UnsafeSeedTargetError, assertSafeSeedTarget } from "./guard";

const url = (host: string, db: string) =>
  `postgresql://captable:password@${host}:5432/${db}`;

describe("assertSafeSeedTarget", () => {
  it.each([
    url("localhost", "captable"),
    url("127.0.0.1", "captable"),
    url("[::1]", "captable"),
    url("db.internal.example", "captable_e2e"),
    url("db.internal.example", "captable_test"),
    `${url("db.internal.example", "E2E")}?schema=public`,
  ])("allows %s", (DATABASE_URL) => {
    expect(() => assertSafeSeedTarget({ DATABASE_URL })).not.toThrow();
  });

  it.each([
    url("db.internal.example", "captable"),
    url("prod-db.example", "captable_prod"),
    url("10.0.0.5", "captable"),
  ])("refuses remote, non-test database %s", (DATABASE_URL) => {
    expect(() => assertSafeSeedTarget({ DATABASE_URL })).toThrow(
      UnsafeSeedTargetError,
    );
  });

  it("refuses a missing or invalid DATABASE_URL", () => {
    expect(() => assertSafeSeedTarget({})).toThrow(/not set/);
    expect(() => assertSafeSeedTarget({ DATABASE_URL: "nope" })).toThrow(
      /not a valid URL/,
    );
  });

  it("allows an explicit opt-in", () => {
    expect(() =>
      assertSafeSeedTarget({
        DATABASE_URL: url("db.internal.example", "captable"),
        E2E_ALLOW_SEED: "1",
      }),
    ).not.toThrow();
  });

  it("always refuses NODE_ENV=production, even with the opt-in", () => {
    expect(() =>
      assertSafeSeedTarget({
        DATABASE_URL: url("localhost", "captable_e2e"),
        NODE_ENV: "production",
        E2E_ALLOW_SEED: "1",
      }),
    ).toThrow(/production/);
  });

  it("explains how to fix it", () => {
    expect(() =>
      assertSafeSeedTarget({ DATABASE_URL: url("db.example", "captable") }),
    ).toThrow(/E2E_ALLOW_SEED=1/);
  });
});
