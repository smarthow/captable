import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import {
  LedgerListInputSchema,
  ReversalInputSchema,
  TransactionFlowInputSchema,
} from "@/lib/transactions/schemas";
import {
  getDocumentUrl,
  getLedgerEntry,
  getReferenceData,
  listLedger,
  recordFlow,
  reverseEntry,
} from "@/server/transactions/service";
import {
  createTRPCRouter,
  withAuth,
  type withAuthTrpcContextType,
} from "@/trpc/api/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

/** Authorizes the session user on `transactions` in their active company. */
async function requireTransactions(
  ctx: withAuthTrpcContextType,
  action: TAuthorizeAction,
) {
  const { id: userId, companyId } = ctx.session.user;
  const result = await authorize(
    { type: "user", userId },
    "transactions",
    action,
    companyId,
    { tx: ctx.db },
  );
  if (!result.allowed) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `You are not allowed to ${action} transactions`,
    });
  }
  return result.membership;
}

const actorOf = (ctx: withAuthTrpcContextType, memberId: string) => ({
  userId: ctx.session.user.id,
  memberId,
  userName: ctx.session.user.name ?? null,
  companyId: ctx.session.user.companyId,
  requestIp: ctx.requestIp,
  userAgent: ctx.userAgent,
  via: "web",
});

const MUTATION_TIMEOUT_MS = 20_000;

export const transactionsRouter = createTRPCRouter({
  list: withAuth.input(LedgerListInputSchema).query(async ({ ctx, input }) => {
    const { companyId } = await requireTransactions(ctx, "read");
    return listLedger(ctx.db, companyId, input);
  }),

  get: withAuth
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const { companyId } = await requireTransactions(ctx, "read");
      const entry = await getLedgerEntry(ctx.db, companyId, input.id);
      if (!entry) throw new TRPCError({ code: "NOT_FOUND" });
      return entry;
    }),

  reference: withAuth.query(async ({ ctx }) => {
    const { companyId, userId } = await requireTransactions(ctx, "read");
    const canCreate = (
      await authorize(
        { type: "user", userId },
        "transactions",
        "create",
        companyId,
        {
          tx: ctx.db,
        },
      )
    ).allowed;
    return getReferenceData(ctx.db, companyId, { canCreate, asOf: new Date() });
  }),

  record: withAuth
    .input(TransactionFlowInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { memberId } = await requireTransactions(ctx, "create");
      return ctx.db.$transaction(
        (tx) => recordFlow(tx, actorOf(ctx, memberId), input, new Date()),
        { timeout: MUTATION_TIMEOUT_MS },
      );
    }),

  reverse: withAuth
    .input(ReversalInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { memberId } = await requireTransactions(ctx, "create");
      return ctx.db.$transaction(
        (tx) => reverseEntry(tx, actorOf(ctx, memberId), input, new Date()),
        { timeout: MUTATION_TIMEOUT_MS },
      );
    }),

  documentUrl: withAuth
    .input(z.object({ documentId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const { companyId } = await requireTransactions(ctx, "read");
      const result = await getDocumentUrl(ctx.db, companyId, input.documentId);
      if (!result) throw new TRPCError({ code: "NOT_FOUND" });
      return result;
    }),
});
