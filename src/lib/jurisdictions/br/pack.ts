import { genericPack } from "../generic";
import { templatesForEntity } from "../shared/catalog";
import { type RuleIssue, isoDate } from "../shared/rules";
import type {
  ComplianceEvent,
  JurisdictionPack,
  PackCompanyContext,
  PackValidationContext,
  ValidationIssue,
} from "../types";
import {
  BR_ENTITY_TYPES,
  BR_INSTRUMENT_TEMPLATES,
  BR_INSTRUMENT_TYPES,
  BR_PRESET,
  BR_VESTING_TEMPLATES,
} from "./catalog";
import { brComplianceEvents } from "./compliance";
import { brReports } from "./reports";
import { validateCapitalSocial } from "./validations";

const LTDA = BR_ENTITY_TYPES[0];
if (!LTDA) throw new Error("BR pack requires at least one entity type");

const isSa = (ctx: PackCompanyContext) => ctx.entityType === "SA";

/**
 * Capital social consistency of the current company state. Reported as
 * warnings: a pre-existing inconsistency must not block unrelated actions.
 * Only checked when every class has a nominal value (Ltda quotas, or S.A.
 * shares with par value), since no-par capital allocation is not in context.
 */
function capitalIssues(ctx: PackCompanyContext): RuleIssue[] {
  if (!ctx.capital) return [];
  const allHavePar = ctx.shareClasses.every((c) => c.parValue.greaterThan(0));
  if (!allHavePar) return [];
  return validateCapitalSocial({
    entityType: isSa(ctx) ? "SA" : "LTDA",
    declaredCapital: ctx.capital.declared,
    paidInCapital: ctx.capital.paidIn,
    authorizedCapital: ctx.capital.authorized ?? null,
    classes: ctx.shareClasses.map((c) => ({
      classId: c.id,
      name: c.name,
      classType: c.kind,
      // Voting rights are not part of the context; the 50% non-voting
      // preferred limit is enforced where share classes are edited.
      voting: "FULL" as const,
      subscribed: c.issued,
      nominalValue: c.parValue,
    })),
  }).map((i) => ({ ...i, severity: "warning" as const }));
}

/** Issuing equity changes the capital social and needs a corporate act. */
function amendmentIssue(ctx: PackCompanyContext): RuleIssue {
  return isSa(ctx)
    ? {
        code: "br.capital_increase_approval_required",
        severity: "warning",
        reference: "Lei 6.404/76 arts. 166 e 168",
        message:
          "Capital increase: requires a shareholders' meeting, or a board resolution within the authorized capital, filed at the Junta Comercial.",
      }
    : {
        code: "br.contract_amendment_required",
        severity: "warning",
        reference: "Código Civil arts. 997, 999 e 1.081; Lei 8.934/94 art. 36",
        message:
          "Issuing quotas changes the capital social: sign an alteração contratual and file it at the Junta Comercial within 30 days.",
      };
}

function validateBr(ctx: PackValidationContext): ValidationIssue[] {
  const core = genericPack.validate(ctx);
  const issues: RuleIssue[] = [];
  const { subject } = ctx;

  const issuesEquity =
    subject.type === "round" ||
    (subject.transaction.type === "ISSUANCE" &&
      subject.transaction.kind === "SHARE");
  if (issuesEquity) {
    issues.push(amendmentIssue(ctx), ...capitalIssues(ctx));
  }

  // Only grants: exercises and cancellations do not create a new option.
  if (
    subject.type === "transaction" &&
    subject.transaction.kind === "OPTION" &&
    subject.transaction.type === "ISSUANCE"
  ) {
    if (!isSa(ctx)) {
      issues.push({
        code: "br.ltda_option_plan",
        severity: "warning",
        message:
          "Ltda quotas have no statutory option plan; options are contractual and exercise requires a contract amendment.",
      });
    }
  }

  return [...core, ...issues];
}

function complianceBr(ctx: PackCompanyContext): ComplianceEvent[] {
  const events = brComplianceEvents({
    companyId: ctx.companyId,
    entityType: isSa(ctx) ? "SA" : "LTDA",
    asOf: ctx.asOf,
    // `registeredAt: null` marks an act pending registration at the Junta
    // Comercial; `undefined` means the act needs no registration.
    corporateActs: (ctx.corporateActs ?? [])
      .filter((a) => a.registeredAt === null)
      .map((a) => ({
        actId: a.id,
        title: `${a.kind}, ${isoDate(a.date)}`,
        signedAt: a.date,
      })),
    convertibles: (ctx.convertibles ?? []).flatMap((c) =>
      c.maturityDate
        ? [
            {
              instrumentId: c.id,
              title: `${c.templateCode ?? c.kind} ${
                c.currency
              } ${c.principal.toFixed(2)}`,
              maturityDate: c.maturityDate,
            },
          ]
        : [],
    ),
  });
  return [...genericPack.complianceEvents(ctx), ...events].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
  );
}

export const brPack: JurisdictionPack = {
  code: BR_PRESET.code,
  label: BR_PRESET.label,
  version: "1.0.0",
  entityTypes: BR_ENTITY_TYPES.map(({ code, label, equityUnit }) => ({
    code,
    label,
    equityUnit,
  })),
  instrumentTypes: BR_INSTRUMENT_TYPES,
  valuationTypes: ["INDEPENDENT_APPRAISAL", "BOARD_DETERMINATION"],
  defaults: {
    functionalCurrency: BR_PRESET.functionalCurrency,
    locale: BR_PRESET.locale,
    entityType: LTDA.code,
    vestingTemplates: BR_VESTING_TEMPLATES,
    instrumentTemplates: templatesForEntity(BR_INSTRUMENT_TEMPLATES, LTDA),
  },
  validate: validateBr,
  reports: brReports,
  complianceEvents: complianceBr,
  documentTemplates: [
    {
      id: "br.alteracao-contratual",
      label: "Alteração contratual",
      kind: "alteracao-contratual",
    },
    {
      id: "br.ata-assembleia",
      label: "Ata de assembleia",
      kind: "board-consent",
    },
  ],
};
