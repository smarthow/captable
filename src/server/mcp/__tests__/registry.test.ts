import { OAUTH_SCOPE_NAMES } from "@/lib/oauth/scopes";
import { describe, expect, it } from "vitest";
import { RESOURCES } from "../resources";
import { TOOLS } from "../tools";

/**
 * Mirrors the shared scope grammar used by `authorize()` for delegated actors:
 * `<subject>:<verb>`, plural aliases, `write` = create|update|delete. If a tool
 * declared a permission its scope does not cover, the delegated check would
 * deny it for everyone; this test catches that at build time.
 */
const ALIASES: Record<string, string> = {
  stakeholders: "stakeholder",
  settings: "company-settings",
};

function scopeCovers(scope: string, subject: string, action: string) {
  const [raw, verb] = scope.split(":") as [string, string];
  if ((ALIASES[raw] ?? raw) !== subject) return false;
  return (
    verb === action ||
    verb === "*" ||
    (verb === "write" && ["create", "update", "delete"].includes(action))
  );
}

describe("MCP tool registry", () => {
  it("has unique snake_case names", () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it.each(TOOLS.map((t) => [t.name, t] as const))(
    "%s: scope covers its RBAC permission",
    (_n, tool) => {
      expect(OAUTH_SCOPE_NAMES).toContain(tool.scope);
      expect(
        scopeCovers(
          tool.scope,
          tool.permission.subject,
          tool.permission.action,
        ),
      ).toBe(true);
    },
  );

  it.each(TOOLS.map((t) => [t.name, t] as const))(
    "%s: annotations are consistent",
    (_n, tool) => {
      const { readOnlyHint, destructiveHint } = tool.annotations;
      if (readOnlyHint) {
        expect(destructiveHint).toBe(false);
        expect(tool.permission.action).toBe("read");
        expect(tool.scope.endsWith(":read")).toBe(true);
      }
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.sideEffects).toBeTruthy();
    },
  );

  it.each(TOOLS.map((t) => [t.name, t] as const))(
    "%s: examples satisfy the input schema",
    (_n, tool) => {
      for (const ex of tool.examples)
        expect(() => tool.input.parse(ex.input)).not.toThrow();
    },
  );

  it.each(
    TOOLS.filter((t) => !t.annotations.readOnlyHint).map(
      (t) => [t.name, t] as const,
    ),
  )(
    "%s: write tool uses a write scope and a mutating permission",
    (_n, tool) => {
      expect(tool.scope.endsWith(":write")).toBe(true);
      expect(["create", "update", "delete"]).toContain(tool.permission.action);
      if (tool.annotations.destructiveHint) {
        expect(tool.sideEffects.toLowerCase()).toMatch(
          /delet|cancel|revok|remov/,
        );
      }
    },
  );
});

describe("MCP resources registry", () => {
  it.each(RESOURCES.map((r) => [r.name, r] as const))(
    "%s: backed by a read-only tool with the same read scope",
    (_n, resource) => {
      expect(resource.tool.annotations.readOnlyHint).toBe(true);
      expect(resource.scope).toBe(resource.tool.scope);
      expect(resource.scope.endsWith(":read")).toBe(true);
      expect(resource.uriTemplate).toContain("{companyId}");
      expect(() =>
        resource.tool.input.parse(
          resource.args({ companyId: "c", date: "2026-12-31" }),
        ),
      ).not.toThrow();
    },
  );

  it("resource names are unique", () => {
    const names = RESOURCES.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
