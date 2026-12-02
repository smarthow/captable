import { generatePublicId } from "@/common/id";
import {
  type ConvertibleNoteStatus,
  canTransition,
  isTerminal,
} from "@/lib/captable/convertible-note";
import { Audit } from "@/server/audit";
import type { TPrismaOrTransaction } from "@/server/db";
import { authorizeFundraise } from "@/server/fundraise/authorize";
import { withAuth } from "@/trpc/api/trpc";
import { TRPCError } from "@trpc/server";
import {
  CONVERTIBLE_NOTE_SELECT,
  getNoteTemplateOptions,
  notFound,
  toConvertibleNoteData,
} from "./helpers";
import { nextNotePublicIdFrom, withPublicIdRetry } from "./public-id";
import { fractionToPercent } from "./rates";
import {
  ZodConvertibleNoteIdSchema,
  ZodCreateConvertibleNoteSchema,
  ZodTransitionConvertibleNoteSchema,
  ZodUpdateConvertibleNoteSchema,
} from "./schema";
import {
  serializeConvertibleNote,
  summarizeConvertibleNotes,
} from "./serialize";

/** Next sequential public id for the company, e.g. CN-07 (gaps not reused). */
async function nextNotePublicId(db: TPrismaOrTransaction, companyId: string) {
  const existing = await db.convertibleNote.findMany({
    where: { companyId, publicId: { startsWith: "CN-" } },
    select: { publicId: true },
  });
  return nextNotePublicIdFrom(existing.map((n) => n.publicId));
}

async function attachDocuments(
  db: TPrismaOrTransaction,
  args: {
    companyId: string;
    memberId: string;
    noteId: string;
    documents: { bucketId: string; name: string }[];
  },
) {
  if (!args.documents.length) return;
  await db.document.createMany({
    data: args.documents.map((doc) => ({
      companyId: args.companyId,
      uploaderId: args.memberId,
      publicId: generatePublicId(),
      name: doc.name,
      bucketId: doc.bucketId,
      convertibleNoteId: args.noteId,
    })),
    skipDuplicates: true,
  });
}

export const listConvertibleNotesProcedure = withAuth.query(
  async ({ ctx: { db, session } }) => {
    const membership = await authorizeFundraise(session, "read");
    const rows = await db.convertibleNote.findMany({
      where: { companyId: membership.companyId },
      select: CONVERTIBLE_NOTE_SELECT,
      orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
    });
    const asOf = new Date();
    const data = rows.map((row) => serializeConvertibleNote(row, asOf));
    return { asOf, data, summary: summarizeConvertibleNotes(data) };
  },
);

export const getConvertibleNoteProcedure = withAuth
  .input(ZodConvertibleNoteIdSchema)
  .query(async ({ ctx: { db, session }, input }) => {
    const membership = await authorizeFundraise(session, "read");
    const row = await db.convertibleNote.findFirst({
      where: { id: input.id, companyId: membership.companyId },
      select: CONVERTIBLE_NOTE_SELECT,
    });
    if (!row) notFound();
    return serializeConvertibleNote(row, new Date());
  });

export const getConvertibleNoteTemplatesProcedure = withAuth.query(
  async ({ ctx: { db, session } }) => {
    const membership = await authorizeFundraise(session, "read");
    const [templates, settings] = await Promise.all([
      getNoteTemplateOptions(db, membership.companyId),
      db.companySettings.findUnique({
        where: { companyId: membership.companyId },
        select: { functionalCurrency: true },
      }),
    ]);
    return {
      // Rates in template defaults are fractions; the form works in percent.
      templates: templates.map(({ code, name, defaults }) => ({
        code,
        name,
        defaults: {
          conversionCap: defaults?.valuationCap ?? null,
          discountRatePct: defaults?.discountRate
            ? fractionToPercent(defaults.discountRate)
            : null,
          interestRatePct: defaults?.interestRate
            ? fractionToPercent(defaults.interestRate)
            : null,
          interestMethod: defaults?.interestMethod ?? null,
          termMonths: defaults?.termMonths ?? null,
        },
      })),
      functionalCurrency: settings?.functionalCurrency ?? "USD",
    };
  },
);

export const createConvertibleNoteProcedure = withAuth
  .input(ZodCreateConvertibleNoteSchema)
  .mutation(async ({ ctx, input }) => {
    const { db, session, requestIp, userAgent } = ctx;

    // A concurrent create may take the same CN-NN; retry in a fresh transaction.
    const note = await withPublicIdRetry(() =>
      db.$transaction(async (tx) => {
        const { companyId, memberId } = await authorizeFundraise(
          session,
          "create",
          tx,
        );
        const { data, stakeholder } = await toConvertibleNoteData(
          tx,
          companyId,
          input.note,
        );
        const note = await tx.convertibleNote.create({
          data: {
            ...data,
            companyId,
            publicId: await nextNotePublicId(tx, companyId),
            status: "DRAFT",
          },
          select: { id: true, publicId: true },
        });
        await attachDocuments(tx, {
          companyId,
          memberId,
          noteId: note.id,
          documents: input.documents,
        });
        await Audit.create(
          {
            action: "convertibleNote.created",
            companyId,
            actor: { type: "user", id: session.user.id },
            context: { requestIp, userAgent },
            target: [{ type: "convertibleNote", id: note.id }],
            summary: `${session.user.name} created convertible note ${
              note.publicId
            } for ${stakeholder.name} (${
              data.currency
            } ${data.capital.toString()}).`,
          },
          tx,
        );
        return note;
      }),
    );

    return { success: true as const, note };
  });

export const updateConvertibleNoteProcedure = withAuth
  .input(ZodUpdateConvertibleNoteSchema)
  .mutation(async ({ ctx, input }) => {
    const { db, session, requestIp, userAgent } = ctx;

    await db.$transaction(async (tx) => {
      const { companyId, memberId } = await authorizeFundraise(
        session,
        "update",
        tx,
      );
      const existing = await tx.convertibleNote.findFirst({
        where: { id: input.id, companyId },
        select: {
          id: true,
          publicId: true,
          status: true,
          instrumentTemplateCode: true,
        },
      });
      if (!existing) notFound();
      if (isTerminal(existing.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `A ${existing.status.toLowerCase()} note can no longer be edited.`,
        });
      }

      const { data } = await toConvertibleNoteData(
        tx,
        companyId,
        input.note,
        existing.instrumentTemplateCode,
      );
      await tx.convertibleNote.update({
        where: { id: existing.id },
        data,
      });
      await attachDocuments(tx, {
        companyId,
        memberId,
        noteId: existing.id,
        documents: input.documents,
      });
      await Audit.create(
        {
          action: "convertibleNote.updated",
          companyId,
          actor: { type: "user", id: session.user.id },
          context: { requestIp, userAgent },
          target: [{ type: "convertibleNote", id: existing.id }],
          summary: `${session.user.name} updated convertible note ${existing.publicId}.`,
        },
        tx,
      );
    });

    return { success: true as const };
  });

/** Only notes that never became binding can be deleted. */
const DELETABLE: ConvertibleNoteStatus[] = ["DRAFT", "CANCELLED"];

export const deleteConvertibleNoteProcedure = withAuth
  .input(ZodConvertibleNoteIdSchema)
  .mutation(async ({ ctx, input }) => {
    const { db, session, requestIp, userAgent } = ctx;

    await db.$transaction(async (tx) => {
      const { companyId } = await authorizeFundraise(session, "delete", tx);
      const existing = await tx.convertibleNote.findFirst({
        where: { id: input.id, companyId },
        select: { id: true, publicId: true, status: true },
      });
      if (!existing) notFound();
      if (!DELETABLE.includes(existing.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Only draft or cancelled notes can be deleted.",
        });
      }
      await tx.convertibleNote.delete({ where: { id: existing.id } });
      await Audit.create(
        {
          action: "convertibleNote.deleted",
          companyId,
          actor: { type: "user", id: session.user.id },
          context: { requestIp, userAgent },
          target: [{ type: "convertibleNote", id: existing.id }],
          summary: `${session.user.name} deleted convertible note ${existing.publicId}.`,
        },
        tx,
      );
    });

    return { success: true as const };
  });

export const transitionConvertibleNoteProcedure = withAuth
  .input(ZodTransitionConvertibleNoteSchema)
  .mutation(async ({ ctx, input }) => {
    const { db, session, requestIp, userAgent } = ctx;

    if (input.status === "CONVERTED") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Use the conversion flow to convert a note.",
      });
    }

    await db.$transaction(async (tx) => {
      const { companyId } = await authorizeFundraise(session, "update", tx);
      const existing = await tx.convertibleNote.findFirst({
        where: { id: input.id, companyId },
        select: { id: true, publicId: true, status: true },
      });
      if (!existing) notFound();
      if (!canTransition(existing.status, input.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Cannot change status from ${existing.status} to ${input.status}.`,
        });
      }
      await tx.convertibleNote.update({
        where: { id: existing.id },
        data: {
          status: input.status,
          // Repayment stops interest accrual.
          ...(input.status === "REPAID" && { settledAt: new Date() }),
        },
      });
      await Audit.create(
        {
          action: "convertibleNote.status-changed",
          companyId,
          actor: { type: "user", id: session.user.id },
          context: { requestIp, userAgent },
          target: [{ type: "convertibleNote", id: existing.id }],
          summary: `${session.user.name} changed convertible note ${existing.publicId} from ${existing.status} to ${input.status}.`,
        },
        tx,
      );
    });

    return { success: true as const };
  });
