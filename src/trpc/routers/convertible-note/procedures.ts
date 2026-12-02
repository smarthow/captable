import { generatePublicId } from "@/common/id";
import {
  type ConvertibleNoteStatus,
  canTransition,
  isConvertible,
  isTerminal,
} from "@/lib/captable/convertible-note";
import { Audit } from "@/server/audit";
import type { TPrismaOrTransaction } from "@/server/db";
import { authorizeFundraise } from "@/server/fundraise/authorize";
import {
  noteToInstrument,
  previewConversion,
} from "@/server/fundraise/conversion-preview";
import {
  ledgerActionForTransition,
  ledgerLockedChanges,
} from "@/server/fundraise/convertible-ledger";
import { loadInstrumentTemplates } from "@/server/fundraise/instrument-templates";
import { withLedgerErrors } from "@/server/fundraise/post-convertible";
import {
  type ConvertibleRef,
  closeConvertible,
  convertConvertible,
  issueConvertible,
} from "@/server/transactions/ledger-writer";
import { withAuth, type withAuthTrpcContextType } from "@/trpc/api/trpc";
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
  ZodConvertConvertibleNoteSchema,
  ZodConvertibleNoteIdSchema,
  ZodCreateConvertibleNoteSchema,
  ZodTransitionConvertibleNoteSchema,
  ZodUpdateConvertibleNoteSchema,
} from "./schema";
import {
  serializeConvertibleNote,
  summarizeConvertibleNotes,
} from "./serialize";

/** Ledger-writer reference for a note, attributed to the signed-in user. */
function noteLedgerRef(
  ctx: Pick<withAuthTrpcContextType, "session" | "requestIp" | "userAgent">,
  companyId: string,
  note: { id: string; stakeholderId: string; currency: string },
  effectiveDate: Date,
  documentId: string | null = null,
): ConvertibleRef {
  return {
    companyId,
    actorUserId: ctx.session.user.id,
    requestIp: ctx.requestIp,
    userAgent: ctx.userAgent,
    via: "convertible-notes",
    kind: "CONVERTIBLE_NOTE",
    instrumentId: note.id,
    stakeholderId: note.stakeholderId,
    currency: note.currency,
    effectiveDate,
    documentId,
  };
}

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
          stakeholderId: true,
          capital: true,
          currency: true,
          issueDate: true,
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
      // Once posted, holder / principal / currency / issue date live in the
      // ledger; changing them here would desync it.
      const locked = ledgerLockedChanges(existing.status, existing, data);
      if (locked.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `An active note's ${locked.join(
            ", ",
          )} cannot be edited because it is recorded in the ledger. Cancel the note and issue a new one to correct it.`,
        });
      }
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
        select: {
          id: true,
          publicId: true,
          status: true,
          stakeholderId: true,
          capital: true,
          currency: true,
          issueDate: true,
        },
      });
      if (!existing) notFound();
      if (!canTransition(existing.status, input.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Cannot change status from ${existing.status} to ${input.status}.`,
        });
      }
      const now = new Date();
      const action = ledgerActionForTransition(existing.status, input.status);
      if (action === "ISSUE") {
        await withLedgerErrors(() =>
          issueConvertible(tx, {
            ...noteLedgerRef(ctx, companyId, existing, existing.issueDate),
            principal: existing.capital,
          }),
        );
      } else if (action === "CLOSE") {
        await withLedgerErrors(() =>
          closeConvertible(tx, {
            ...noteLedgerRef(ctx, companyId, existing, now),
            principal: existing.capital,
            notes: input.status === "REPAID" ? "Repaid" : "Cancelled",
          }),
        );
      }
      await tx.convertibleNote.update({
        where: { id: existing.id },
        data: {
          status: input.status,
          // Repayment stops interest accrual.
          ...(input.status === "REPAID" && { settledAt: now }),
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

/**
 * Converts an outstanding note at a priced round: the engine computes the
 * shares (principal + interest accrued to the round date, best of cap and
 * discount), then a CONVERSION + share ISSUANCE are posted to the ledger and
 * the note becomes CONVERTED, all in one DB transaction.
 */
export const convertConvertibleNoteProcedure = withAuth
  .input(ZodConvertConvertibleNoteSchema)
  .mutation(({ ctx, input }) => {
    const { db, session, requestIp, userAgent } = ctx;
    const conversionDate = new Date(input.conversionDate);

    return db.$transaction(async (tx) => {
      const { companyId } = await authorizeFundraise(session, "update", tx);
      const note = await tx.convertibleNote.findFirst({
        where: { id: input.id, companyId },
      });
      if (!note) notFound();
      if (!isConvertible(note.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Only active or matured notes can be converted.",
        });
      }
      if (conversionDate < note.issueDate) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "The round date cannot be before the note's issue date.",
        });
      }
      const shareClass = await tx.shareClass.findFirst({
        where: { id: input.shareClassId, companyId },
        select: { id: true, name: true },
      });
      if (!shareClass) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Share class not found.",
        });
      }

      const templates = await loadInstrumentTemplates(tx, companyId);
      let result: ReturnType<typeof previewConversion>;
      try {
        result = previewConversion(
          noteToInstrument(note, templates, conversionDate),
          {
            conversionDate,
            roundPricePerShare: input.roundPricePerShare,
            companyCapitalization: BigInt(input.companyCapitalization),
            label: note.publicId,
          },
        );
      } catch (error) {
        if (error instanceof RangeError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
      if (BigInt(result.shares) <= 0n) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This conversion would issue no shares.",
        });
      }

      await withLedgerErrors(() =>
        convertConvertible(tx, {
          ...noteLedgerRef(
            ctx,
            companyId,
            note,
            conversionDate,
            input.documentId ?? null,
          ),
          conversionAmount: result.conversionAmount,
          pricePerShare: result.conversionPrice,
          shares: BigInt(result.shares),
          shareClassId: shareClass.id,
        }),
      );
      await tx.convertibleNote.update({
        where: { id: note.id },
        data: { status: "CONVERTED", settledAt: conversionDate },
      });
      await Audit.create(
        {
          action: "convertibleNote.converted",
          companyId,
          actor: { type: "user", id: session.user.id },
          context: { requestIp, userAgent },
          target: [{ type: "convertibleNote", id: note.id }],
          summary: `${session.user.name} converted convertible note ${
            note.publicId
          } into ${result.shares} ${shareClass.name} shares at ${
            result.currency
          } ${
            result.conversionPrice
          } (${result.priceBasis.toLowerCase()} price).`,
        },
        tx,
      );
      return { success: true as const, conversion: result };
    });
  });
