import { Audit } from "@/server/audit";
import type { CapTableRouterDeps } from "@/trpc/routers/captable-router/router";
import { TRPCError } from "@trpc/server";

const todayUtc = () => new Date().toISOString().slice(0, 10);

/**
 * Production dependencies of the `captable` tRPC router.
 *
 * PENDING W3 CONTRACT: `authorizeRead` must delegate to
 * `authorize(actor, "captable", "read", companyId)` and `loadView` to the
 * engine in `src/lib/captable` + the jurisdiction pack hook. Until that
 * contract merges both fail closed.
 */
export const capTableRouterDeps: CapTableRouterDeps = {
  authorizeRead: async () => {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Cap table permissions are not configured yet.",
    });
  },

  loadView: async () => {
    throw new TRPCError({
      code: "NOT_IMPLEMENTED",
      message: "Cap table engine is not available yet.",
    });
  },

  auditExport: async (ctx, { companyId, asOf, mode }) => {
    await Audit.create(
      {
        action: "captable.exported",
        companyId,
        actor: { type: "user", id: ctx.session.user.id },
        context: { userAgent: ctx.userAgent, requestIp: ctx.requestIp },
        target: [{ type: "company", id: companyId }],
        summary: `${ctx.session.user.name} exported the ${mode} cap table as of ${asOf} (CSV)`,
      },
      ctx.db,
    );
  },

  today: todayUtc,
};
