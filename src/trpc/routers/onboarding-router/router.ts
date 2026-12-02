import { generatePublicId } from "@/common/id";
import { CorporateStructureError } from "@/lib/corporate-structure/schema";
import { applyOnboardingPreset } from "@/server/corporate-structure/service";
import { createTRPCRouter, withAuth } from "@/trpc/api/trpc";
import { ZodOnboardCompanyMutationSchema } from "./schema";

import { Audit } from "@/server/audit";

// HERE: Reusing this same router for new company, onboarding and edit company.
export const onboardingRouter = createTRPCRouter({
  onboard: withAuth
    .input(ZodOnboardCompanyMutationSchema)
    .mutation(async ({ ctx, input }) => {
      const { userAgent, requestIp } = ctx;
      try {
        const { publicId } = await ctx.db.$transaction(async (tx) => {
          const publicId = generatePublicId();

          const { jurisdiction, ...rest } = input;
          const company = await tx.company.create({
            data: {
              ...rest.company,
              incorporationDate: new Date(input.company.incorporationDate),
              publicId,
            },
          });

          const user = await tx.user.update({
            where: {
              id: ctx.session.user.id,
            },
            data: {
              name: `${input.user.name}`,
              email: `${input.user.email}`,
            },
            select: {
              id: true,
              name: true,
            },
          });

          await tx.member.create({
            data: {
              isOnboarded: true,
              status: "ACTIVE",
              title: input.user.title,
              userId: user.id,
              companyId: company.id,
              lastAccessed: new Date(),
            },
          });

          await Audit.create(
            {
              action: "user.onboarded",
              companyId: company.id,
              actor: { type: "user", id: user.id },
              context: {
                userAgent,
                requestIp,
              },
              target: [{ type: "company", id: company.id }],
              summary: `${user.name} onboarded ${company.name}`,
            },
            tx,
          );

          if (jurisdiction) {
            await applyOnboardingPreset(tx, company.id, jurisdiction, {
              incorporationDate: company.incorporationDate,
              actor: {
                userId: user.id,
                userName: user.name,
                requestIp,
                userAgent,
              },
            });
          }

          await Audit.create(
            {
              action: "company.created",
              companyId: company.id,
              actor: { type: "user", id: user.id },
              context: {
                userAgent,
                requestIp,
              },
              target: [{ type: "company", id: company.id }],
              summary: `${user.name} created company ${company.name}`,
            },
            tx,
          );

          return { publicId };
        });

        return { success: true, message: "successfully onboarded", publicId };
      } catch (error) {
        if (error instanceof CorporateStructureError) {
          // Preset problems (e.g. missing authorized shares): `code` is an
          // i18n key the form shows localized.
          return {
            success: false,
            message: error.message,
            code: error.code,
          };
        }
        console.error("Error onboarding:", error);
        return {
          success: false,
          message:
            "Oops, something went wrong while onboarding. Please try again.",
        };
      }
    }),
});
