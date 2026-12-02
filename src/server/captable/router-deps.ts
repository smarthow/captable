import { authorize } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import type { CapTableRouterDeps } from "@/trpc/routers/captable-router/router";
import { TRPCError } from "@trpc/server";
import { buildCapTableViewModel } from "./build-view-model";
import { loadCapTableInputs } from "./load-inputs";

const todayUtc = () => new Date().toISOString().slice(0, 10);

/** Production dependencies of the `captable` tRPC router. */
export const capTableRouterDeps: CapTableRouterDeps = {
  authorizeRead: async (ctx, companyId) => {
    const result = await authorize(
      { type: "user", userId: ctx.session.user.id },
      "captable",
      "read",
      companyId,
      { tx: ctx.db },
    );
    if (!result.allowed) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "You are not allowed to view this cap table.",
      });
    }
  },

  loadView: async (args) =>
    buildCapTableViewModel(await loadCapTableInputs(args)),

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
