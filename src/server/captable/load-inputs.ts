import type { InstrumentKind } from "@/lib/captable";
import { toDecimal, toDecimalOrNull } from "@/lib/captable/decimal";
import { ledgerEntryFromPrisma } from "@/lib/captable/from-prisma";
import type { CapTableViewMode } from "@/lib/captable-view/types";
import { instrumentTemplatesSchema } from "@/lib/company-settings";
import { getPack } from "@/lib/jurisdictions";
import type { TPrismaOrTransaction } from "@/server/db";
import type { CapTableInputs, InstrumentTerms } from "./build-view-model";

const endOfDayUtc = (isoDate: string) => new Date(`${isoDate}T23:59:59.999Z`);

type SafeKindSource = {
  type: "PRE_MONEY" | "POST_MONEY";
  mfn: boolean;
};

const safeKind = ({ type, mfn }: SafeKindSource): InstrumentKind => {
  if (mfn) return "SAFE_MFN";
  return type === "PRE_MONEY" ? "SAFE_PRE_MONEY" : "SAFE_POST_MONEY";
};

/**
 * Loads everything the cap table engine needs for one company and date.
 * Read-only; callers must have authorized `captable:read` first.
 */
export const loadCapTableInputs = async ({
  db,
  companyId,
  asOf,
  mode,
}: {
  db: TPrismaOrTransaction;
  companyId: string;
  asOf: string;
  mode: CapTableViewMode;
}): Promise<CapTableInputs> => {
  const cutoff = endOfDayUtc(asOf);

  const [
    settings,
    ledger,
    equityPlans,
    shareClasses,
    stakeholders,
    safes,
    notes,
    scenario,
  ] = await Promise.all([
    db.companySettings.findUnique({
      where: { companyId },
      select: {
        jurisdictionCode: true,
        functionalCurrency: true,
        locale: true,
        instrumentTemplates: true,
      },
    }),
    db.securityTransaction.findMany({
      where: { companyId, status: "POSTED", effectiveDate: { lte: cutoff } },
      orderBy: [{ effectiveDate: "asc" }, { sequence: "asc" }],
    }),
    db.equityPlan.findMany({
      where: { companyId, boardApprovalDate: { lte: cutoff } },
      select: {
        id: true,
        shareClassId: true,
        initialSharesReserved: true,
        defaultCancellatonBehavior: true,
      },
    }),
    db.shareClass.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        classType: true,
        initialSharesAuthorized: true,
        parValue: true,
      },
      orderBy: { idx: "asc" },
    }),
    db.stakeholder.findMany({
      where: { companyId },
      select: { id: true, name: true, currentRelationship: true },
    }),
    db.safe.findMany({
      where: { companyId },
      select: {
        id: true,
        publicId: true,
        type: true,
        mfn: true,
        instrumentTemplateKey: true,
        currency: true,
        issueDate: true,
        valuationCap: true,
        discountRate: true,
        stakeholder: { select: { id: true, name: true } },
      },
    }),
    db.convertibleNote.findMany({
      where: { companyId },
      select: {
        id: true,
        publicId: true,
        instrumentTemplateKey: true,
        currency: true,
        issueDate: true,
        maturityDate: true,
        conversionCap: true,
        discountRate: true,
        interestRate: true,
        stakeholder: { select: { id: true, name: true } },
      },
    }),
    db.fundingRound.findFirst({
      where: {
        companyId,
        status: { in: ["SCENARIO", "DRAFT"] },
        preMoneyValuation: { not: null },
      },
      orderBy: { updatedAt: "desc" },
      select: { name: true, preMoneyValuation: true, newMoney: true },
    }),
  ]);

  const pack = getPack(settings?.jurisdictionCode);
  const templates = instrumentTemplatesSchema.safeParse(
    settings?.instrumentTemplates ?? [],
  );
  const templateKind = new Map(
    (templates.success ? templates.data : []).map((t) => [t.key, t.kind]),
  );
  const kindFor = (key: string | null, fallback: InstrumentKind) =>
    (key && templateKind.get(key)) || fallback;

  const instruments: InstrumentTerms[] = [
    ...safes.map((safe) => ({
      id: safe.id,
      publicId: safe.publicId,
      kind: kindFor(safe.instrumentTemplateKey, safeKind(safe)),
      stakeholderId: safe.stakeholder.id,
      holderName: safe.stakeholder.name,
      currency: safe.currency,
      issueDate: safe.issueDate,
      valuationCap: toDecimalOrNull(safe.valuationCap),
      discountRate: toDecimalOrNull(safe.discountRate),
      interestRate: null,
      maturityDate: null,
    })),
    ...notes.map((note) => ({
      id: note.id,
      publicId: note.publicId,
      kind: kindFor(note.instrumentTemplateKey, "CONVERTIBLE_NOTE"),
      stakeholderId: note.stakeholder.id,
      holderName: note.stakeholder.name,
      currency: note.currency,
      issueDate: note.issueDate,
      valuationCap: toDecimalOrNull(note.conversionCap),
      discountRate: toDecimalOrNull(note.discountRate),
      interestRate: toDecimalOrNull(note.interestRate),
      maturityDate: note.maturityDate,
    })),
  ];

  return {
    companyId,
    asOf,
    mode,
    settings: {
      jurisdictionCode: settings?.jurisdictionCode ?? pack.code,
      functionalCurrency:
        settings?.functionalCurrency ?? pack.defaults.functionalCurrency,
      locale: settings?.locale ?? pack.defaults.locale,
    },
    ledger: ledger.map(ledgerEntryFromPrisma),
    equityPlans: equityPlans.map((plan) => ({
      id: plan.id,
      shareClassId: plan.shareClassId,
      reserved: plan.initialSharesReserved,
      cancellationBehavior:
        plan.defaultCancellatonBehavior === "RETIRE" ? "RETIRE" : "RETURN_TO_POOL",
    })),
    shareClasses: shareClasses.map((shareClass) => ({
      id: shareClass.id,
      name: shareClass.name,
      kind: shareClass.classType === "PREFERRED" ? "PREFERRED" : "COMMON",
      authorizedShares: shareClass.initialSharesAuthorized,
      parValue: toDecimal(shareClass.parValue),
    })),
    stakeholders: stakeholders.map((stakeholder) => ({
      id: stakeholder.id,
      name: stakeholder.name,
      relationship: stakeholder.currentRelationship,
    })),
    instruments,
    scenario:
      scenario?.preMoneyValuation != null
        ? {
            name: scenario.name,
            preMoneyValuation: toDecimal(scenario.preMoneyValuation),
            newMoney: toDecimalOrNull(scenario.newMoney),
          }
        : null,
  };
};
