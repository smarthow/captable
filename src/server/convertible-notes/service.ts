import { generatePublicId } from "@/common/id";
import { type Actor, assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import type { TPrisma, TPrismaOrTransaction } from "@/server/db";
import { toConvertibleNoteData } from "@/trpc/routers/convertible-note/helpers";
import {
  nextNotePublicIdFrom,
  withPublicIdRetry,
} from "@/trpc/routers/convertible-note/public-id";
import type { TypeZodConvertibleNoteFieldsSchema } from "@/trpc/routers/convertible-note/schema";

/**
 * Convertible-note writes shared by tRPC and MCP (W6's logic, moved here).
 * Authorizes `fundraise` with `authorize()` inside the transaction and audits
 * every write. New notes are always DRAFT: they reach the ledger only when a
 * person issues them (status transition) in the app.
 */

export interface ConvertibleNoteDeps {
  db: TPrisma;
  actor: Actor;
  companyId: string;
  request: {
    requestIp: string;
    userAgent: string;
    /** For audit summaries, e.g. "Ana Lima" or "Ana Lima via Claude". */
    actorName: string;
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

export async function attachNoteDocuments(
  db: TPrismaOrTransaction,
  args: {
    companyId: string;
    memberId: string;
    noteId: string;
    documents: ReadonlyArray<{ bucketId: string; name: string }>;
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

/** Creates a DRAFT convertible note (nothing is posted to the ledger). */
export function createConvertibleNote(
  deps: ConvertibleNoteDeps,
  input: {
    note: TypeZodConvertibleNoteFieldsSchema;
    documents?: ReadonlyArray<{ bucketId: string; name: string }>;
  },
): Promise<{ id: string; publicId: string }> {
  const { db, actor, companyId, request } = deps;
  // A concurrent create may take the same CN-NN; retry in a fresh transaction.
  return withPublicIdRetry(() =>
    db.$transaction(async (tx) => {
      const { memberId } = await assertAuthorized(
        actor,
        "fundraise",
        "create",
        companyId,
        { tx },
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
      await attachNoteDocuments(tx, {
        companyId,
        memberId,
        noteId: note.id,
        documents: input.documents ?? [],
      });
      await Audit.create(
        {
          action: "convertibleNote.created",
          companyId,
          actor: { type: "user", id: actor.userId },
          context: {
            requestIp: request.requestIp,
            userAgent: request.userAgent,
          },
          target: [{ type: "convertibleNote", id: note.id }],
          summary: `${request.actorName} created convertible note ${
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
}
