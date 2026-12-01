/**
 * Shared contract every JurisdictionPack must pass. Call `runPackContract(pack)`
 * from a `*.test.ts` file next to the pack. Test-only module (imports vitest).
 */
import { describe, expect, test } from "vitest";
import { Decimal } from "../captable/decimal";
import { companySettingsSchema } from "../company-settings";
import type {
  JurisdictionPack,
  PackCompanyContext,
  PackValidationContext,
  ProposedTransaction,
  RoundDraft,
} from "./types";

// biome-ignore lint/suspicious/noExportsInTest: shared pack contract suite, imported by each pack test
export const contractContext = (
  overrides: Partial<PackCompanyContext> = {},
): PackCompanyContext => ({
  asOf: new Date("2026-01-01T00:00:00Z"),
  companyId: "company_test",
  jurisdictionCode: "TEST",
  entityType: "CORPORATION",
  functionalCurrency: "USD",
  shareClasses: [
    {
      id: "class_common",
      name: "Common",
      kind: "COMMON",
      authorizedShares: 10_000_000n,
      issued: 8_000_000n,
      reserved: 1_000_000n,
      parValue: new Decimal("0.00001"),
    },
  ],
  poolReserved: 1_000_000n,
  latestValuation: null,
  ...overrides,
});

// biome-ignore lint/suspicious/noExportsInTest: shared pack contract suite, imported by each pack test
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
  toStakeholderId: "sh_1",
  shareClassId: "class_common",
  ...overrides,
});

// biome-ignore lint/suspicious/noExportsInTest: shared pack contract suite, imported by each pack test
export const validRoundDraft = (
  overrides: Partial<RoundDraft> = {},
): RoundDraft => ({
  shareClassId: "class_common",
  pricePerShare: new Decimal("1.25"),
  issuances: [{ shareClassId: "class_common", quantity: 100_000n }],
  ...overrides,
});

const txContext = (
  pack: JurisdictionPack,
  transaction: ProposedTransaction,
): PackValidationContext => ({
  ...contractContext({
    jurisdictionCode: pack.code,
    entityType: pack.defaults.entityType,
    functionalCurrency: pack.defaults.functionalCurrency,
  }),
  subject: { type: "transaction", transaction },
});

// biome-ignore lint/suspicious/noExportsInTest: shared pack contract suite, imported by each pack test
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
      expect(parsed.error?.issues ?? []).toEqual([]);
      expect(pack.entityTypes.map((e) => e.code)).toContain(d.entityType);
    });

    test("instrument types are unique and default templates use declared codes", () => {
      const codes = pack.instrumentTypes.map((i) => i.code);
      expect(new Set(codes).size).toBe(codes.length);
      for (const t of pack.defaults.instrumentTemplates) {
        expect(codes).toContain(t.code);
      }
    });

    test("accepts a structurally valid issuance and round without errors", () => {
      const txIssues = pack.validate(txContext(pack, validShareIssuance()));
      expect(txIssues.filter((i) => i.severity === "error")).toEqual([]);
      const roundIssues = pack.validate({
        ...txContext(pack, validShareIssuance()),
        subject: { type: "round", round: validRoundDraft() },
      });
      expect(roundIssues.filter((i) => i.severity === "error")).toEqual([]);
    });

    test("rejects structurally invalid transactions (core rules)", () => {
      const codes = pack
        .validate(
          txContext(
            pack,
            validShareIssuance({ quantity: -1n, currency: "usd" }),
          ),
        )
        .map((i) => i.code);
      expect(codes).toContain("core.negative_quantity");
      expect(codes).toContain("core.invalid_currency");
    });

    test("flags authorized-shares overflow on issuance and round", () => {
      const tooMany = 5_000_000n;
      const txCodes = pack
        .validate(txContext(pack, validShareIssuance({ quantity: tooMany })))
        .filter((i) => i.severity === "error")
        .map((i) => i.code);
      expect(txCodes.some((c) => c.endsWith("authorized_exceeded"))).toBe(true);
      const roundCodes = pack
        .validate({
          ...txContext(pack, validShareIssuance()),
          subject: {
            type: "round",
            round: validRoundDraft({
              issuances: [{ shareClassId: "class_common", quantity: tooMany }],
            }),
          },
        })
        .map((i) => i.code);
      expect(roundCodes.some((c) => c.endsWith("authorized_exceeded"))).toBe(
        true,
      );
    });

    test("issue codes are namespaced", () => {
      const issues = pack.validate(
        txContext(
          pack,
          validShareIssuance({ quantity: 0n, toStakeholderId: null }),
        ),
      );
      expect(issues.length).toBeGreaterThan(0);
      for (const issue of issues) {
        expect(issue.code).toMatch(/^[a-z0-9-]+\.[a-z0-9_]+$/);
      }
    });

    test("complianceEvents is pure and returns dated, coded events", () => {
      const ctx = contractContext({
        latestValuation: {
          type: "X",
          effectiveDate: new Date("2025-01-01"),
          expiresAt: new Date("2025-12-01"),
          fmvPerShare: new Decimal(1),
        },
      });
      const a = pack.complianceEvents(ctx);
      expect(a).toEqual(pack.complianceEvents(ctx));
      for (const e of a) {
        expect(e.dueDate).toBeInstanceOf(Date);
        expect(e.code).toMatch(/^[a-z0-9-]+\.[a-z0-9_]+$/);
      }
    });

    test("report ids are unique and prefixed with the pack code", () => {
      const ids = pack.reports.map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids)
        expect(id.startsWith(`${pack.code.toLowerCase()}.`)).toBe(true);
    });
  });
}
