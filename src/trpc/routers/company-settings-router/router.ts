import {
  CorporateStructureError,
  corporateStructureInputSchema,
} from "@/lib/corporate-structure";
import {
  buildCompanyPresetFor,
  jurisdictionPresets,
} from "@/lib/jurisdictions";
import { type TAuthorizeAction, authorize } from "@/lib/rbac/authorize";
import { runSerializable } from "@/server/corporate-structure/retry";
import {
  getCorporateStructure,
  updateCorporateStructure,
} from "@/server/corporate-structure/service";
import {
  createTRPCRouter,
  withAuth,
  type withAuthTrpcContextType,
} from "@/trpc/api/trpc";
import { Prisma } from "@prisma/client";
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
      enabledInstrumentTemplates: e.enabledInstrumentTemplates,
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
        // Serializable: the group-cycle check and the parent update must not
        // race with a concurrent re-link of an ancestor. Serialization
        // failures (P2034) are retried, then reported as a conflict.
        return await runSerializable(() =>
          ctx.db.$transaction(
            async (tx) => {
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
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          ),
        );
      } catch (error) {
        if (error instanceof CorporateStructureError) {
          // The code is an i18n key; the UI shows the localized message.
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: error.code,
            cause: error,
          });
        }
        throw error;
      }
    }),
});
