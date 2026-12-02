import { capTableCsvFilename, capTableToCsv } from "@/lib/captable-view/csv";
import {
  CapTableQuerySchema,
  type CapTableViewMode,
  type CapTableViewModel,
} from "@/lib/captable-view/types";
import type { TPrismaOrTransaction } from "@/server/db";
import { createTRPCRouter, withAuth } from "@/trpc/api/trpc";
import type { Session } from "next-auth";

export type CapTableActorContext = {
  db: TPrismaOrTransaction;
  session: Session;
  requestIp: string;
  userAgent: string;
};

export type CapTableRouterDeps = {
  /**
   * Must throw (TRPCError FORBIDDEN) unless the actor may
   * `authorize(actor, "captable", "read", companyId)`.
   */
  authorizeRead: (
    ctx: CapTableActorContext,
    companyId: string,
  ) => Promise<void>;
  /** Builds the view from the engine and the company's jurisdiction pack. */
  loadView: (args: {
    db: TPrismaOrTransaction;
    companyId: string;
    asOf: string;
    mode: CapTableViewMode;
  }) => Promise<CapTableViewModel>;
  /** Records the CSV export in the company audit log. */
  auditExport: (
    ctx: CapTableActorContext,
    args: { companyId: string; asOf: string; mode: CapTableViewMode },
  ) => Promise<void>;
  /** Today's calendar date (YYYY-MM-DD) used when `asOf` is omitted. */
  today: () => string;
};

export const createCaptableRouter = (deps: CapTableRouterDeps) => {
  const resolve = async (
    ctx: CapTableActorContext,
    input: { asOf?: string; mode: CapTableViewMode },
  ) => {
    const { companyId } = ctx.session.user;
    await deps.authorizeRead(ctx, companyId);

    const asOf = input.asOf ?? deps.today();
    const view = await deps.loadView({
      db: ctx.db,
      companyId,
      asOf,
      mode: input.mode,
    });

    return { companyId, asOf, view };
  };

  return createTRPCRouter({
    get: withAuth
      .input(CapTableQuerySchema)
      .query(async ({ ctx, input }) => (await resolve(ctx, input)).view),

    // A mutation rather than a query: every export is written to the audit
    // log, so it must not be cached, prefetched or retried implicitly.
    exportCsv: withAuth
      .input(CapTableQuerySchema)
      .mutation(async ({ ctx, input }) => {
        const { companyId, asOf, view } = await resolve(ctx, input);

        await deps.auditExport(ctx, { companyId, asOf, mode: input.mode });

        return {
          filename: capTableCsvFilename(view),
          content: capTableToCsv(view),
        };
      }),
  });
};
