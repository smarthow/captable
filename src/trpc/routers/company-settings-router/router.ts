import {
  GroupStructureError,
  corporateStructureInputSchema,
} from "@/lib/corporate-structure";
import {
  buildCompanyPresetFor,
  jurisdictionPresets,
} from "@/lib/jurisdictions";
import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import {
  getCorporateStructure,
  updateCorporateStructure,
} from "@/server/corporate-structure/service";
import {
  createTRPCRouter,
  withAuth,
  type withAuthTrpcContextType,
} from "@/trpc/api/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

/** Authorizes the session user on `company-settings` in their active company. */
async function requireCompanySettings(
  ctx: withAuthTrpcContextType,
  action: TAuthorizeAction,
) {
  const { id: userId, companyId } = ctx.session.user;
  const result = await authorize(
    { type: "user", userId },
    "company-settings",
    action,
    companyId,
    { tx: ctx.db },
  );
  if (!result.allowed) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `You are not allowed to ${action} company settings`,
    });
  }
  return result.membership;
}

/** Jurisdiction catalog for pickers (no company data). */
const catalog = () =>
  jurisdictionPresets.map((p) => ({
    code: p.code,
    label: p.label,
    functionalCurrency: p.functionalCurrency,
    locale: p.locale,
    entityTypes: p.entityTypes.map((e) => ({
      code: e.code,
      label: e.label,
      equityUnit: e.equityUnit,
      defaultShareClasses: e.defaultShareClasses,
    })),
    instrumentTemplates: [...p.instrumentTemplates],
  }));

export const companySettingsRouter = createTRPCRouter({
  /** Jurisdictions, entity types and templates offered at onboarding. */
  catalog: withAuth.query(() => catalog()),

  /** Preview of what a jurisdiction + entity type pre-configures. */
  preset: withAuth
    .input(
      z.object({
        jurisdictionCode: z.string().min(1),
        entityType: z.string().min(1),
      }),
    )
    .query(({ input }) => {
      try {
        return buildCompanyPresetFor(input.jurisdictionCode, input.entityType);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "Invalid preset",
        });
      }
    }),

  get: withAuth.query(async ({ ctx }) => {
    const { companyId, userId } = await requireCompanySettings(ctx, "read");
    const canUpdate = (
      await authorize(
        { type: "user", userId },
        "company-settings",
        "update",
        companyId,
        { tx: ctx.db },
      )
    ).allowed;
    return {
      ...(await getCorporateStructure(ctx.db, companyId, userId)),
      catalog: catalog(),
      canUpdate,
    };
  }),

  update: withAuth
    .input(corporateStructureInputSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const companyId = ctx.session.user.companyId;
      try {
        return await ctx.db.$transaction(async (tx) => {
          const result = await authorize(
            { type: "user", userId },
            "company-settings",
            "update",
            companyId,
            { tx },
          );
          if (!result.allowed) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "You are not allowed to update company settings",
            });
          }
          return updateCorporateStructure(tx, companyId, input, {
            userId,
            userName: ctx.session.user.name ?? null,
            requestIp: ctx.requestIp,
            userAgent: ctx.userAgent,
          });
        });
      } catch (error) {
        if (error instanceof GroupStructureError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
        }
        throw error;
      }
    }),
});
