import type { ConversionMethod, InstrumentTemplate } from "@/lib/captable";
import type { CapTableViewMode } from "@/lib/captable-view/types";
import { toDecimal, toDecimalOrNull } from "@/lib/captable/decimal";
import { ledgerEntriesFromPrisma } from "@/lib/captable/from-prisma";
import { instrumentTemplatesSchema } from "@/lib/company-settings";
import { getPack } from "@/lib/jurisdictions";
import type { TPrismaOrTransaction } from "@/server/db";
import type { CapTableInputs, InstrumentTerms } from "./build-view-model";

const endOfDayUtc = (isoDate: string) => new Date(`${isoDate}T23:59:59.999Z`);

type SafeMethodSource = {
  type: "PRE_MONEY" | "POST_MONEY";
  mfn: boolean;
};

/** Conversion method for SAFEs recorded without an instrument template. */
const safeMethod = ({ type, mfn }: SafeMethodSource): ConversionMethod => {
  if (mfn) return "MFN_SAFE";
  return type === "PRE_MONEY" ? "PRE_MONEY_SAFE" : "POST_MONEY_SAFE";
};

const METHOD_LABELS: Record<ConversionMethod, string> = {
  POST_MONEY_SAFE: "Post-money SAFE",
  PRE_MONEY_SAFE: "Pre-money SAFE",
  MFN_SAFE: "MFN SAFE",
  CONVERTIBLE_NOTE: "Convertible note",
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
      // Stored FX for foreign-currency cash (see ledgerEntriesFromPrisma).
      include: { investment: { select: { amount: true, currency: true } } },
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
        instrumentTemplateCode: true,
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
        instrumentTemplateCode: true,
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
  // Empty (or invalid) company templates fall back to the pack defaults.
  const parsed = instrumentTemplatesSchema.safeParse(
    settings?.instrumentTemplates ?? [],
  );
  const templates: readonly InstrumentTemplate[] =
    parsed.success && parsed.data.length > 0
      ? parsed.data
      : pack.defaults.instrumentTemplates;
  const templateByCode = new Map(templates.map((t) => [t.code, t]));

  const describeInstrument = (
    code: string | null,
    fallback: ConversionMethod,
  ) => {
    const template = code ? templateByCode.get(code) : undefined;
    const method = template?.method ?? fallback;
    return {
      method,
      templateCode: code,
      label:
        template?.name ??
        pack.instrumentTypes.find((type) => type.code === code)?.label ??
        METHOD_LABELS[method],
    };
  };

  const instruments: InstrumentTerms[] = [
    ...safes.map((safe) => ({
      id: safe.id,
      publicId: safe.publicId,
      ...describeInstrument(safe.instrumentTemplateCode, safeMethod(safe)),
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
      ...describeInstrument(note.instrumentTemplateCode, "CONVERTIBLE_NOTE"),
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

  const functionalCurrency =
    settings?.functionalCurrency ?? pack.defaults.functionalCurrency;

  return {
    companyId,
    asOf,
    mode,
    settings: {
      jurisdictionCode: settings?.jurisdictionCode ?? pack.code,
      functionalCurrency,
      locale: settings?.locale ?? pack.defaults.locale,
    },
    ledger: ledgerEntriesFromPrisma(ledger, functionalCurrency),
    equityPlans: equityPlans.map((plan) => ({
      id: plan.id,
      shareClassId: plan.shareClassId,
      reserved: plan.initialSharesReserved,
      cancellationBehavior:
        plan.defaultCancellatonBehavior === "RETIRE"
          ? ("RETIRE" as const)
          : ("RETURN_TO_POOL" as const),
    })),
    shareClasses: shareClasses.map((shareClass) => ({
      id: shareClass.id,
      name: shareClass.name,
      kind:
        shareClass.classType === "PREFERRED"
          ? ("PREFERRED" as const)
          : ("COMMON" as const),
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
