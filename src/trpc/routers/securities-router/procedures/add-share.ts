import { createShare } from "@/server/shares/service";
import { ledgerErrorResponse } from "@/server/transactions/issuance-sync";
import { withAuth } from "@/trpc/api/trpc";
import { ZodAddShareMutationSchema } from "../schema";

export const addShareProcedure = withAuth
  .input(ZodAddShareMutationSchema)
  .mutation(async ({ ctx, input }) => {
    const { userAgent, requestIp } = ctx;
    const user = ctx.session.user;

    try {
      // Authorization (securities:create), tenant checks, the Share, its
      // documents, Audit and the ISSUANCE ledger entry all live in the
      // shared service (same code path as the REST API and MCP).
      await createShare(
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
          shareClassId: input.shareClassId,
          status: input.status,
          certificateId: input.certificateId,
          quantity: input.quantity,
          pricePerShare: input.pricePerShare,
          capitalContribution: input.capitalContribution,
          ipContribution: input.ipContribution,
          debtCancelled: input.debtCancelled,
          otherContributions: input.otherContributions,
          cliffMonths: input.cliffMonths,
          vestingMonths: input.vestingMonths,
          companyLegends: input.companyLegends,
          issueDate: new Date(input.issueDate),
          rule144Date: new Date(input.rule144Date),
          vestingStartDate: new Date(input.vestingStartDate),
          boardApprovalDate: new Date(input.boardApprovalDate),
          documents: input.documents,
        },
      );

      return {
        success: true,
        message: "🎉 Successfully added a share",
      };
    } catch (error) {
      const ledgerError = ledgerErrorResponse(error);
      if (ledgerError) {
        return { success: false, message: ledgerError.message };
      }
      console.error("Error adding shares: ", error);
      return {
        success: false,
        message: "Please use unique Certificate Id.",
      };
    }
  });
