import type { TPrismaOrTransaction } from "@/server/db";
import { loadInstrumentTemplates } from "@/server/fundraise/instrument-templates";
import { Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import {
  type ConvertibleNoteTemplateOption,
  convertibleNoteTemplates,
  findNoteTemplate,
} from "./instrument-types";
import { percentToFraction } from "./rates";
import type { TypeZodConvertibleNoteFieldsSchema } from "./schema";

export const CONVERTIBLE_NOTE_SELECT = {
  id: true,
  publicId: true,
  status: true,
  type: true,
  instrumentTemplateCode: true,
  capital: true,
  currency: true,
  conversionCap: true,
  discountRate: true,
  mfn: true,
  additionalTerms: true,
  interestRate: true,
  interestMethod: true,
  interestAccrual: true,
  interestPaymentSchedule: true,
  issueDate: true,
  boardApprovalDate: true,
  maturityDate: true,
  settledAt: true,
  createdAt: true,
  stakeholder: { select: { id: true, name: true } },
  documents: {
    select: {
      id: true,
      name: true,
      createdAt: true,
      uploader: { select: { user: { select: { name: true } } } },
      bucket: { select: { key: true, mimeType: true, size: true } },
    },
  },
} satisfies Prisma.ConvertibleNoteSelect;

/** Enabled convertible-note templates for a company (or its pack defaults). */
export async function getNoteTemplateOptions(
  db: TPrismaOrTransaction,
  companyId: string,
): Promise<ConvertibleNoteTemplateOption[]> {
  return convertibleNoteTemplates(await loadInstrumentTemplates(db, companyId));
}

/**
 * Validates the note against the company's enabled templates and maps the
 * form fields to Prisma data (Decimal money, fractional rates, UTC dates).
 * When editing, the note may keep its current template even if that template
 * has since been disabled.
 */
export async function toConvertibleNoteData(
  db: TPrismaOrTransaction,
  companyId: string,
  note: TypeZodConvertibleNoteFieldsSchema,
  existingTemplateCode?: string | null,
) {
  const template = findNoteTemplate(
    await getNoteTemplateOptions(db, companyId),
    note.instrumentTemplateCode,
  );
  const keepsCurrent =
    !!existingTemplateCode && existingTemplateCode === note.instrumentTemplateCode;
  if (!template && !keepsCurrent) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This instrument type is not enabled for the company.",
    });
  }

  const stakeholder = await db.stakeholder.findFirst({
    where: { id: note.stakeholderId, companyId },
    select: { id: true, name: true },
  });
  if (!stakeholder) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Stakeholder not found.",
    });
  }

  const dec = (v: string | null) => (v === null ? null : new Prisma.Decimal(v));
  const rate = (pct: string | null) =>
    pct === null ? null : percentToFraction(pct);
  const hasInterest = note.interestRate !== null;

  return {
    stakeholder,
    data: {
      type: "NOTE" as const,
      instrumentTemplateCode: note.instrumentTemplateCode,
      stakeholderId: stakeholder.id,
      capital: new Prisma.Decimal(note.capital),
      currency: note.currency,
      conversionCap: dec(note.conversionCap),
      discountRate: rate(note.discountRate),
      mfn: note.mfn,
      additionalTerms: note.additionalTerms || null,
      interestRate: rate(note.interestRate),
      interestMethod: hasInterest ? (note.interestMethod ?? null) : null,
      interestAccrual: hasInterest ? (note.interestAccrual ?? null) : null,
      interestPaymentSchedule: hasInterest
        ? (note.interestPaymentSchedule ?? null)
        : null,
      issueDate: new Date(note.issueDate),
      boardApprovalDate: new Date(note.boardApprovalDate),
      maturityDate: note.maturityDate ? new Date(note.maturityDate) : null,
    },
  };
}

export function notFound(): never {
  throw new TRPCError({
    code: "NOT_FOUND",
    message: "Convertible note not found.",
  });
}
