import { checkAuthorizedShares } from "../captable/authorized";
import type { InstrumentTemplate, VestingTemplate } from "../captable/types";
import {
  validateRoundStructure,
  validateTransactionStructure,
} from "./core-validation";
import type { ComplianceEvent, JurisdictionPack } from "./types";

export const GENERIC_JURISDICTION_CODE = "GENERIC";

export const STANDARD_VESTING_TEMPLATE: VestingTemplate = {
  key: "standard-48-12",
  label: "4 years, 1-year cliff, monthly",
  vestingMonths: 48,
  cliffMonths: 12,
  frequencyMonths: 1,
  acceleration: "NONE",
};

export const CORE_INSTRUMENT_TEMPLATES: readonly InstrumentTemplate[] = [
  { key: "safe-post-money", kind: "SAFE_POST_MONEY", label: "Post-money SAFE", enabled: true },
  { key: "safe-pre-money", kind: "SAFE_PRE_MONEY", label: "Pre-money SAFE", enabled: false },
  { key: "safe-mfn", kind: "SAFE_MFN", label: "MFN SAFE", enabled: false },
  {
    key: "convertible-note",
    kind: "CONVERTIBLE_NOTE",
    label: "Convertible note",
    enabled: true,
    defaults: { interestMethod: "SIMPLE", termMonths: 24 },
  },
];

const VALUATION_EXPIRY_WARNING_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * Fallback pack: only the agnostic core, no jurisdiction-specific rules.
 * Lets any company use the platform from day one. Other packs should call
 * `genericPack.validate` / `complianceEvents` and add their own rules.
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
  instrumentTypes: [
    { kind: "SAFE_POST_MONEY", label: "Post-money SAFE", securityKind: "SAFE" },
    { kind: "SAFE_PRE_MONEY", label: "Pre-money SAFE", securityKind: "SAFE" },
    { kind: "SAFE_MFN", label: "MFN SAFE", securityKind: "SAFE" },
    { kind: "CONVERTIBLE_NOTE", label: "Convertible note", securityKind: "CONVERTIBLE_NOTE" },
  ],
  valuationTypes: ["INDEPENDENT_APPRAISAL", "BOARD_DETERMINATION"],
  defaults: {
    functionalCurrency: "USD",
    locale: "en-US",
    entityType: "CORPORATION",
    vestingTemplates: [STANDARD_VESTING_TEMPLATE],
    instrumentTemplates: CORE_INSTRUMENT_TEMPLATES,
  },

  validate(ctx) {
    const { subject } = ctx;
    if (subject.type === "transaction") {
      const issues = validateTransactionStructure(subject.transaction);
      const tx = subject.transaction;
      const issuesShares =
        tx.type === "ISSUANCE" && (tx.kind === "SHARE" || tx.kind === "WARRANT") && tx.shareClassId;
      if (issuesShares && tx.shareClassId) {
        issues.push(
          ...checkAuthorizedShares({
            shareClasses: ctx.shareClasses,
            proposed: [{ shareClassId: tx.shareClassId, quantity: tx.quantity }],
          }),
        );
      }
      return issues;
    }
    return [
      ...validateRoundStructure(subject.round),
      ...checkAuthorizedShares({
        shareClasses: ctx.shareClasses,
        proposed: subject.round.issuances,
      }),
    ];
  },

  reports: [],

  complianceEvents(ctx) {
    const events: ComplianceEvent[] = [];
    const valuation = ctx.latestValuation;
    const expiresAt = valuation?.expiresAt;
    if (expiresAt) {
      const daysLeft = (expiresAt.getTime() - ctx.asOf.getTime()) / DAY_MS;
      if (daysLeft <= VALUATION_EXPIRY_WARNING_DAYS) {
        events.push({
          code: "core.valuation_expiry",
          title: daysLeft < 0 ? "Valuation expired" : "Valuation expiring soon",
          dueDate: expiresAt,
          severity: daysLeft < 0 ? "error" : "warning",
          description: "Refresh the fair-market valuation before granting new equity.",
          ...(valuation?.id ? { refs: [valuation.id] } : {}),
        });
      }
    }
    return events;
  },

  documentTemplates: [],
};
