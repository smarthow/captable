import { genericPack } from "../generic";
import {
  STANDARD_VESTING_TEMPLATES,
  templatesForEntity,
} from "../shared/catalog";
import { type RuleIssue, isoDate } from "../shared/rules";
import type {
  ComplianceEvent,
  JurisdictionPack,
  PackCompanyContext,
  PackValidationContext,
  ShareClassState,
  ValidationIssue,
} from "../types";
import {
  US_DE_ENTITY_TYPES,
  US_DE_INSTRUMENT_TEMPLATES,
  US_DE_INSTRUMENT_TYPES,
  US_DE_PRESET,
} from "./catalog";
import { usDeComplianceEvents } from "./compliance";
import { usDeReports } from "./reports";
import {
  type CharterInfo,
  type Valuation409A,
  validateAuthorizedShares,
  validateOptionExercisePrice,
  validateParValue,
  validatePreferredRequiresRestatedCharter,
} from "./validations";

const C_CORP = US_DE_ENTITY_TYPES[0];
if (!C_CORP) throw new Error("US-DE pack requires at least one entity type");

function charterOf(ctx: PackCompanyContext): CharterInfo | null {
  if (!ctx.charter) return null;
  return {
    amendedAndRestated: ctx.charter.amendedAndRestated ?? false,
    effectiveDate: ctx.charter.effectiveDate ?? null,
    authorizedClassIds: [...(ctx.charter.authorizedClassIds ?? [])],
  };
}

function valuationsOf(ctx: PackCompanyContext): Valuation409A[] {
  const list = ctx.valuations?.length
    ? ctx.valuations
    : ctx.latestValuation
      ? [ctx.latestValuation]
      : [];
  return list
    .filter((v) => v.type === "409A")
    .map((v, i) => ({
      id: v.id ?? `valuation_${i}`,
      fmvPerShare: v.fmvPerShare,
      effectiveDate: v.effectiveDate,
      expiresAt: v.expiresAt ?? null,
    }));
}

/**
 * Preferred stock needs an A&R charter. When the server could not provide
 * charter facts the rule is reported as a warning ("verify") instead of
 * blocking the action.
 */
function preferredCharterIssues(
  ctx: PackCompanyContext,
  cls: { id: string; name: string; kind: "COMMON" | "PREFERRED" },
  issueDate: Date,
): RuleIssue[] {
  const issues = validatePreferredRequiresRestatedCharter({
    classId: cls.id,
    name: cls.name,
    classType: cls.kind,
    issueDate,
    charter: charterOf(ctx),
  });
  // Unknown charter facts (no settings, or the defaults: not A&R and no
  // effective date) ask to verify instead of blocking the issuance.
  const c = ctx.charter;
  const unknown = !c || (!c.amendedAndRestated && !c.effectiveDate);
  return unknown
    ? issues.map((i) => ({ ...i, severity: "warning" as const }))
    : issues;
}

/** Authorized-shares overflow caused by as-converted shares (core ignores them). */
function asConvertedIssues(
  ctx: PackCompanyContext,
  proposed: ReadonlyArray<{ shareClassId: string; quantity: bigint }>,
  coreIssues: readonly ValidationIssue[],
): RuleIssue[] {
  const byClass = ctx.asConvertedByClass;
  if (!byClass) return [];
  const flagged = new Set(
    coreIssues
      .filter((i) => i.code === "core.authorized_exceeded")
      .map((i) => i.shareClassId),
  );
  // Only the classes the subject issues into; others are not affected.
  const subjectClasses = new Set(proposed.map((p) => p.shareClassId));
  return validateAuthorizedShares(
    ctx.shareClasses
      .filter((c) => subjectClasses.has(c.id) && !flagged.has(c.id))
      .map((c) => ({
        classId: c.id,
        name: c.name,
        authorizedShares: c.authorizedShares,
        issuedShares: c.issued,
        reservedShares: c.reserved,
        asConvertedShares: byClass[c.id] ?? 0n,
        pendingShares: proposed
          .filter((p) => p.shareClassId === c.id)
          .reduce((sum, p) => sum + p.quantity, 0n),
      })),
  ).map((i) => ({ ...i, shareClassId: i.subjectId }));
}

function classById(
  ctx: PackCompanyContext,
  id: string | null | undefined,
): ShareClassState | undefined {
  return id ? ctx.shareClasses.find((c) => c.id === id) : undefined;
}

function validateUsDe(ctx: PackValidationContext): ValidationIssue[] {
  const core = genericPack.validate(ctx);
  const issues: RuleIssue[] = [];
  const { subject } = ctx;

  if (subject.type === "transaction") {
    const tx = subject.transaction;
    const cls = classById(ctx, tx.shareClassId);
    if (tx.type === "ISSUANCE" && tx.kind === "SHARE" && cls) {
      issues.push(
        ...validateParValue({
          classId: cls.id,
          name: cls.name,
          parValue: cls.parValue,
          issuePricePerShare: tx.pricePerShare ?? undefined,
        }),
        ...preferredCharterIssues(ctx, cls, tx.effectiveDate),
        ...asConvertedIssues(
          ctx,
          [{ shareClassId: cls.id, quantity: tx.quantity }],
          core,
        ),
      );
    }
    // For OPTION issuances `pricePerShare` is the exercise price.
    if (tx.type === "ISSUANCE" && tx.kind === "OPTION" && tx.pricePerShare) {
      const found = validateOptionExercisePrice({
        grantId: tx.optionId ?? tx.id ?? "option",
        grantDate: tx.effectiveDate,
        exercisePrice: tx.pricePerShare,
        valuations: valuationsOf(ctx),
      });
      // Product decision: a missing or expired 409A warns (grants, including
      // historical imports, are not blocked); an exercise price below the FMV
      // of the valuation effective at the grant date stays an error.
      const warnOnly = new Set(["us-de.409a_missing", "us-de.409a_expired"]);
      issues.push(
        ...found.map((i) =>
          warnOnly.has(i.code) ? { ...i, severity: "warning" as const } : i,
        ),
      );
    }
  } else {
    const { round } = subject;
    const cls = classById(ctx, round.shareClassId);
    const target =
      cls ??
      (round.newShareClass ? { id: "new", ...round.newShareClass } : undefined);
    if (target) {
      issues.push(...preferredCharterIssues(ctx, target, ctx.asOf));
    }
    if (cls && round.pricePerShare) {
      issues.push(
        ...validateParValue({
          classId: cls.id,
          name: cls.name,
          parValue: cls.parValue,
          issuePricePerShare: round.pricePerShare,
        }),
      );
    }
    // Round issuances already include the conversion shares, so adding the
    // as-converted convertibles again would double-count them; the core
    // authorized-shares check covers rounds.
  }

  return [...core, ...issues];
}

function complianceUsDe(ctx: PackCompanyContext): ComplianceEvent[] {
  const events = usDeComplianceEvents({
    companyId: ctx.companyId,
    entityType: ctx.entityType === "LLC" ? "LLC" : "C_CORP",
    asOf: ctx.asOf,
    // Only grants subject to vesting need an 83(b) election. Elections already
    // filed are not tracked yet, so only upcoming deadlines are raised.
    restrictedGrants: (ctx.restrictedGrants ?? [])
      .filter((g) => g.hasVesting)
      .map((g) => ({
        grantId: g.id,
        // Holder name when the server provides it; otherwise quantity and
        // grant date tell grants apart.
        stakeholderName:
          g.stakeholderName ?? `${g.quantity} sh, ${isoDate(g.grantDate)}`,
        transferDate: g.grantDate,
      })),
    offerings: (ctx.offerings ?? []).map((o) => ({
      offeringId: o.id,
      name:
        o.name ??
        `${o.kind ?? "Regulation D offering"}, ${isoDate(o.firstSaleDate)}`,
      firstSaleDate: o.firstSaleDate,
    })),
  }).filter(
    // Filing dates of 83(b) elections and Form D are not tracked, so only
    // upcoming deadlines are raised (past ones would stay "overdue" forever).
    (e) =>
      (e.code !== "us-de.83b_election" && e.code !== "us-de.form_d") ||
      e.dueDate.getTime() >= ctx.asOf.getTime() - 86_400_000,
  );
  return [...genericPack.complianceEvents(ctx), ...events].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
  );
}

export const usDePack: JurisdictionPack = {
  code: US_DE_PRESET.code,
  label: US_DE_PRESET.label,
  version: "1.0.0",
  entityTypes: US_DE_ENTITY_TYPES.map(({ code, label, equityUnit }) => ({
    code,
    label,
    equityUnit,
  })),
  instrumentTypes: US_DE_INSTRUMENT_TYPES,
  valuationTypes: ["409A"],
  defaults: {
    functionalCurrency: US_DE_PRESET.functionalCurrency,
    locale: US_DE_PRESET.locale,
    entityType: C_CORP.code,
    vestingTemplates: STANDARD_VESTING_TEMPLATES,
    instrumentTemplates: templatesForEntity(US_DE_INSTRUMENT_TEMPLATES, C_CORP),
  },
  validate: validateUsDe,
  reports: usDeReports,
  complianceEvents: complianceUsDe,
  documentTemplates: [
    {
      id: "us-de.board-consent",
      label: "Board consent",
      kind: "board-consent",
    },
    {
      id: "us-de.stock-certificate",
      label: "Stock certificate",
      kind: "stock-certificate",
    },
    {
      id: "us-de.83b-election",
      label: "83(b) election",
      kind: "83b-election",
    },
  ],
};
