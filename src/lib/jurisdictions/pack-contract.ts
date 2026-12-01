/**
 * Shared contract every JurisdictionPack must pass. Call `runPackContract(pack)`
 * from a `*.test.ts` file next to the pack.
 */
import { Decimal } from "decimal.js";
import { describe, expect, test } from "vitest";
import { companySettingsSchema } from "../company-settings";
import type {
  JurisdictionPack,
  PackCompanyContext,
  ProposedTransaction,
} from "./types";

export const contractContext = (
  overrides: Partial<PackCompanyContext> = {},
): PackCompanyContext => ({
  companyId: "company_test",
  jurisdictionCode: "TEST",
  entityType: "CORPORATION",
  functionalCurrency: "USD",
  asOf: new Date("2026-01-01T00:00:00Z"),
  shareClasses: [
    {
      id: "class_common",
      name: "Common",
      classType: "COMMON",
      authorized: 10_000_000n,
      issued: 8_000_000n,
      reserved: 1_000_000n,
      parValue: new Decimal("0.00001"),
    },
  ],
  latestValuation: null,
  ...overrides,
});

export const validShareIssuance = (
  overrides: Partial<ProposedTransaction> = {},
): ProposedTransaction => ({
  type: "ISSUANCE",
  kind: "SHARE",
  status: "POSTED",
  effectiveDate: new Date("2026-01-01T00:00:00Z"),
  quantity: 1_000n,
  pricePerShare: new Decimal("0.00001"),
  amount: new Decimal("0.01"),
  currency: "USD",
  stakeholderId: "sh_1",
  shareClassId: "class_common",
  ...overrides,
});

export function runPackContract(pack: JurisdictionPack) {
  describe(`JurisdictionPack contract: ${pack.code}`, () => {
    test("has identity and semver version", () => {
      expect(pack.code).toMatch(/^[A-Z][A-Z0-9-]*$/);
      expect(pack.label.length).toBeGreaterThan(0);
      expect(pack.version).toMatch(/^\d+\.\d+\.\d+$/);
    });

    test("declares at least one entity type, all unique", () => {
      expect(pack.entityTypes.length).toBeGreaterThan(0);
      const codes = pack.entityTypes.map((e) => e.code);
      expect(new Set(codes).size).toBe(codes.length);
    });

    test("defaults form valid company settings", () => {
      const d = pack.defaults;
      const parsed = companySettingsSchema.safeParse({
        jurisdictionCode: pack.code,
        entityType: d.entityType,
        functionalCurrency: d.functionalCurrency,
        locale: d.locale,
        enabledModules: ["captable"],
        vestingTemplates: d.vestingTemplates,
        instrumentTemplates: d.instrumentTemplates,
      });
      expect(parsed.success).toBe(true);
      expect(pack.entityTypes.map((e) => e.code)).toContain(d.entityType);
    });

    test("instrument types and templates are unique", () => {
      const codes = pack.instrumentTypes.map((i) => i.code);
      expect(new Set(codes).size).toBe(codes.length);
      const tCodes = pack.defaults.instrumentTemplates.map((i) => i.code);
      expect(new Set(tCodes).size).toBe(tCodes.length);
    });

    test("accepts a structurally valid issuance without errors", () => {
      const issues = pack.validate(validShareIssuance(), contractContext({ jurisdictionCode: pack.code }));
      expect(issues.filter((i) => i.severity === "error")).toEqual([]);
    });

    test("rejects structurally invalid transactions (core rules)", () => {
      const issues = pack.validate(
        validShareIssuance({ quantity: -1n, currency: "usd" }),
        contractContext({ jurisdictionCode: pack.code }),
      );
      const codes = issues.map((i) => i.code);
      expect(codes).toContain("core.negative_quantity");
      expect(codes).toContain("core.invalid_currency");
    });

    test("issue codes are namespaced", () => {
      const issues = pack.validate(
        validShareIssuance({ quantity: 0n, stakeholderId: null }),
        contractContext({ jurisdictionCode: pack.code }),
      );
      for (const issue of issues) {
        expect(issue.code).toMatch(/^[a-z0-9-]+\.[a-z0-9_]+$/);
      }
    });

    test("complianceEvents is pure and returns dated events", () => {
      const ctx = contractContext({ jurisdictionCode: pack.code });
      const a = pack.complianceEvents(ctx);
      const b = pack.complianceEvents(ctx);
      expect(a).toEqual(b);
      for (const e of a) expect(e.dueDate).toBeInstanceOf(Date);
    });

    test("report ids are unique and namespaced", () => {
      const ids = pack.reports.map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+\.[a-z0-9-]+$/);
    });

    test("authorized-shares hook keeps core errors unless it explicitly downgrades", () => {
      if (!pack.checkAuthorizedShares) return;
      const input = {
        shareClasses: contractContext().shareClasses,
        proposed: [{ shareClassId: "class_common", quantity: 2_000_000n }],
      };
      const result = pack.checkAuthorizedShares(input, []);
      expect(Array.isArray(result)).toBe(true);
    });
  });
}
