import { generatePublicId } from "@/common/id";
import { assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import { checkMembership } from "@/server/auth";
import {
  ledgerErrorResponse,
  optionIssuance,
  syncSecurityIssuance,
} from "@/server/transactions/issuance-sync";
import { withAuth } from "@/trpc/api/trpc";
import { ZodAddOptionMutationSchema } from "../schema";

export const addOptionProcedure = withAuth
  .input(ZodAddOptionMutationSchema)
  .mutation(async ({ ctx, input }) => {
    const { userAgent, requestIp } = ctx;
    try {
      const user = ctx.session.user;
      const documents = input.documents;

      await ctx.db.$transaction(async (tx) => {
        const { companyId } = await checkMembership({
          tx,
          session: ctx.session,
        });
        await assertAuthorized(
          { type: "user", userId: user.id },
          "securities",
          "create",
          companyId,
          { tx },
        );

        const data = {
          companyId,
          stakeholderId: input.stakeholderId,
          equityPlanId: input.equityPlanId,
          notes: input.notes,
          grantId: input.grantId,
          quantity: input.quantity,
          exercisePrice: input.exercisePrice,
          type: input.type,
          status: input.status,
          cliffMonths: input.cliffMonths,
          vestingMonths: input.vestingMonths,
          issueDate: new Date(input.issueDate),
          expirationDate: new Date(input.expirationDate),
          vestingStartDate: new Date(input.vestingStartDate),
          boardApprovalDate: new Date(input.boardApprovalDate),
          rule144Date: new Date(input.rule144Date),
        };

        const option = await tx.option.create({ data });
        await syncSecurityIssuance(
          tx,
          { companyId, actorUserId: user.id, requestIp, userAgent },
          { optionId: option.id },
          optionIssuance(option),
        );

        const bulkDocuments = documents.map((doc) => ({
          companyId,
          uploaderId: user.memberId,
          publicId: generatePublicId(),
          name: doc.name,
          bucketId: doc.bucketId,
          optionId: option.id,
        }));

        await tx.document.createMany({
          data: bulkDocuments,
          skipDuplicates: true,
        });

        await Audit.create(
          {
            action: "option.created",
            companyId,
            actor: { type: "user", id: user.id },
            context: {
              userAgent,
              requestIp,
            },
            target: [{ type: "company", id: companyId }],
            summary: `${user.name} added stock option for stakeholder ${input.stakeholderId}`,
          },
          tx,
        );
      });

      return { success: true, message: "🎉 Successfully added an option" };
    } catch (error) {
      const ledgerError = ledgerErrorResponse(error);
      if (ledgerError) {
        return { success: false, message: ledgerError.message };
      }
      console.error("Error adding options:", error);
      return {
        success: false,
        message: "Please use unique Grant Id.",
      };
    }
  });
