import type { InstrumentTemplate, VestingTemplate } from "../captable/types";
import { validateTransactionStructure } from "./core-validation";
import type { ComplianceEvent, JurisdictionPack } from "./types";

export const GENERIC_JURISDICTION_CODE = "GENERIC";

export const STANDARD_VESTING_TEMPLATE: VestingTemplate = {
  id: "standard-48-12",
  name: "4 years, 1-year cliff, monthly",
  vestingMonths: 48,
  cliffMonths: 12,
  frequencyMonths: 1,
  acceleration: "NONE",
};

export const CORE_INSTRUMENT_TEMPLATES: readonly InstrumentTemplate[] = [
  { code: "POST_MONEY_SAFE", name: "Post-money SAFE", kind: "SAFE", method: "POST_MONEY_SAFE", enabled: true },
  { code: "PRE_MONEY_SAFE", name: "Pre-money SAFE", kind: "SAFE", method: "PRE_MONEY_SAFE", enabled: false },
  { code: "MFN_SAFE", name: "MFN SAFE", kind: "SAFE", method: "MFN_SAFE", enabled: false },
  {
    code: "CONVERTIBLE_NOTE",
    name: "Convertible note",
    kind: "CONVERTIBLE_NOTE",
    method: "CONVERTIBLE_NOTE",
    enabled: true,
    defaults: { interestMethod: "SIMPLE", termMonths: 24 },
  },
];

const VALUATION_EXPIRY_WARNING_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * Fallback pack: only the agnostic core, no jurisdiction-specific rules.
 * Lets any company use the platform from day one.
 */
export const genericPack: JurisdictionPack = {
  code: GENERIC_JURISDICTION_CODE,
  label: "Generic (no jurisdiction rules)",
  version: "1.0.0",
  entityTypes: [
    { code: "CORPORATION", label: "Corporation", equityUnit: "SHARE" },
    { code: "LLC", label: "Limited liability company", equityUnit: "UNIT" },
    { code: "PARTNERSHIP", label: "Partnership", equityUnit: "UNIT" },
    { code: "OTHER", label: "Other", equityUnit: "SHARE" },
  ],
  instrumentTypes: CORE_INSTRUMENT_TEMPLATES.map(({ code, name, kind }) => ({
    code,
    label: name,
    kind,
  })),
  valuationTypes: ["INDEPENDENT_APPRAISAL", "BOARD_DETERMINATION"],
  defaults: {
    functionalCurrency: "USD",
    locale: "en-US",
    entityType: "CORPORATION",
    vestingTemplates: [STANDARD_VESTING_TEMPLATE],
    instrumentTemplates: CORE_INSTRUMENT_TEMPLATES,
  },

  validate: (tx) => validateTransactionStructure(tx),

  reports: [],

  complianceEvents(ctx) {
    const events: ComplianceEvent[] = [];
    const expiresAt = ctx.latestValuation?.expiresAt;
    if (expiresAt) {
      const daysLeft = (expiresAt.getTime() - ctx.asOf.getTime()) / DAY_MS;
      if (daysLeft <= VALUATION_EXPIRY_WARNING_DAYS) {
        events.push({
          id: "core.valuation-expiry",
          title: daysLeft < 0 ? "Valuation expired" : "Valuation expiring soon",
          dueDate: expiresAt,
          severity: daysLeft < 0 ? "error" : "warning",
          description:
            "Refresh the fair-market valuation before granting new equity.",
        });
      }
    }
    return events;
  },

  documentTemplates: [],
};
