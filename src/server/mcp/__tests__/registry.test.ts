import { OAUTH_SCOPE_NAMES } from "@/lib/oauth/scopes";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PROMPTS, quarterRange } from "../prompts";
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

describe("MCP prompts registry", () => {
  const sample: Record<string, Record<string, string>> = {
    board_summary: { asOf: "2026-12-31" },
    model_next_round: { preMoneyValuation: "8000000", newMoney: "2000000" },
    quarterly_ledger_review: { quarter: "2026-Q4" },
  };
  const toolNames = new Set(TOOLS.map((t) => t.name));

  it.each(PROMPTS.map((p) => [p.name, p] as const))(
    "%s: uses a read scope and only names tools that exist",
    (_n, prompt) => {
      expect(prompt.scope.endsWith(":read")).toBe(true);
      const args = z.object(prompt.args).parse(sample[prompt.name]);
      const text = prompt.render(args, {
        companyId: "c1",
        today: "2026-12-03",
      });
      const mentioned = text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
      const unknown = mentioned.filter((m) => !toolNames.has(m));
      expect(unknown).toEqual([]);
      expect(mentioned.length).toBeGreaterThan(0);
    },
  );

  it("quarterRange covers whole quarters", () => {
    expect(quarterRange("2026-Q1")).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
    });
    expect(quarterRange("2026-Q2")).toEqual({
      from: "2026-04-01",
      to: "2026-06-30",
    });
    expect(quarterRange("2026-Q4")).toEqual({
      from: "2026-10-01",
      to: "2026-12-31",
    });
  });
});
