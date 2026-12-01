import { describe, expect, test } from "vitest";
import { ADMIN_PERMISSION, DEFAULT_PERMISSION } from "./constants";
import { type Actor, decide, isActionAllowed, scopeAllows } from "./policy";
import type { TPermission } from "./schema";
import { SUBJECTS } from "./subjects";

const user: Actor = { type: "user", userId: "u1" };
const delegated = (scopes: string[]): Actor => ({
  type: "delegated",
  userId: "u1",
  clientId: "c1",
  scopes,
});

describe("subjects", () => {
  test.each([
    "securities",
    "captable",
    "fundraise",
    "transactions",
    "reports",
    "company-settings",
  ] as const)("%s is a registered subject", (s) => {
    expect(SUBJECTS).toContain(s);
  });

  test("admin gets wildcard on every new subject", () => {
    for (const subject of SUBJECTS) {
      expect(isActionAllowed(ADMIN_PERMISSION, subject, "delete")).toBe(true);
    }
  });

  test("default (no role) is denied everything", () => {
    for (const subject of SUBJECTS) {
      expect(isActionAllowed(DEFAULT_PERMISSION, subject, "read")).toBe(false);
    }
  });
});

describe("isActionAllowed", () => {
  const perms: TPermission[] = [
    { subject: "captable", actions: ["read"] },
    { subject: "transactions", actions: ["*"] },
  ];

  test("explicit action", () => {
    expect(isActionAllowed(perms, "captable", "read")).toBe(true);
    expect(isActionAllowed(perms, "captable", "update")).toBe(false);
  });

  test("wildcard", () => {
    expect(isActionAllowed(perms, "transactions", "create")).toBe(true);
  });

  test("subject missing from a custom role denies (default deny)", () => {
    expect(isActionAllowed(perms, "fundraise", "read")).toBe(false);
  });
});

describe("scopeAllows", () => {
  test("exact verb", () => {
    expect(scopeAllows(["captable:read"], "captable", "read")).toBe(true);
    expect(scopeAllows(["captable:read"], "captable", "create")).toBe(false);
  });

  test("write grants create/update/delete but not read", () => {
    for (const a of ["create", "update", "delete"] as const) {
      expect(scopeAllows(["securities:write"], "securities", a)).toBe(true);
    }
    expect(scopeAllows(["securities:write"], "securities", "read")).toBe(false);
  });

  test("aliases", () => {
    expect(scopeAllows(["stakeholders:read"], "stakeholder", "read")).toBe(
      true,
    );
    expect(scopeAllows(["settings:read"], "company-settings", "read")).toBe(
      true,
    );
  });

  test("subject with a hyphen and wildcard verb", () => {
    expect(
      scopeAllows(["company-settings:*"], "company-settings", "update"),
    ).toBe(true);
  });

  test("unknown or malformed scopes grant nothing", () => {
    expect(
      scopeAllows(
        ["captable", ":read", "nope:read", "captable:admin"],
        "captable",
        "read",
      ),
    ).toBe(false);
  });

  test("scope for another subject does not leak", () => {
    expect(scopeAllows(["reports:read"], "captable", "read")).toBe(false);
  });
});

describe("decide", () => {
  const perms: TPermission[] = [
    { subject: "fundraise", actions: ["read", "create"] },
  ];

  test("user: role only", () => {
    expect(decide(user, perms, "fundraise", "create")).toEqual({
      allowed: true,
    });
    expect(decide(user, perms, "fundraise", "delete")).toEqual({
      allowed: false,
      reason: "role",
    });
  });

  test("api-token: role only", () => {
    expect(
      decide({ type: "api-token", userId: "u1" }, perms, "fundraise", "read"),
    ).toEqual({ allowed: true });
  });

  test("delegated: scopes ∩ role", () => {
    expect(
      decide(delegated(["fundraise:write"]), perms, "fundraise", "create"),
    ).toEqual({ allowed: true });
    // scope allows, role does not
    expect(
      decide(delegated(["fundraise:write"]), perms, "fundraise", "delete"),
    ).toEqual({ allowed: false, reason: "role" });
    // role allows, scope does not
    expect(
      decide(delegated(["fundraise:read"]), perms, "fundraise", "create"),
    ).toEqual({ allowed: false, reason: "scope" });
    expect(decide(delegated([]), perms, "fundraise", "read")).toEqual({
      allowed: false,
      reason: "scope",
    });
  });
});
