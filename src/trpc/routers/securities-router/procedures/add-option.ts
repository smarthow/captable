import { createOption } from "@/server/options/service";
import { ledgerErrorResponse } from "@/server/transactions/issuance-sync";
import { withAuth } from "@/trpc/api/trpc";
import { ZodAddOptionMutationSchema } from "../schema";

export const addOptionProcedure = withAuth
  .input(ZodAddOptionMutationSchema)
  .mutation(async ({ ctx, input }) => {
    const { userAgent, requestIp } = ctx;
    try {
      const user = ctx.session.user;
      const documents = input.documents;

      await createOption(
        {
          db: ctx.db,
          actor: { type: "user", userId: user.id },
          companyId: user.companyId,
          request: {
            requestIp,
            userAgent,
            actorName: user.name ?? user.email ?? "A user",
          },
        },
        {
          stakeholderId: input.stakeholderId,
          equityPlanId: input.equityPlanId,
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
          documents,
        },
      );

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
