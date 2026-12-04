import { createSafe } from "@/server/safes/service";
import { ledgerErrorResponse } from "@/server/transactions/issuance-sync";
import { withAuth } from "@/trpc/api/trpc";
import { ZodAddExistingSafeMutationSchema } from "../schema";

export const addExistingSafeProcedure = withAuth
  .input(ZodAddExistingSafeMutationSchema)
  .mutation(async ({ ctx, input }) => {
    const { userAgent, requestIp, session } = ctx;
    const user = ctx.session.user;
    const { documents, ...rest } = input;

    try {
      await createSafe(
        {
          db: ctx.db,
          actor: { type: "user", userId: user.id },
          companyId: session.user.companyId,
          request: {
            requestIp,
            userAgent,
            actorName: user.name ?? user.email ?? "A user",
          },
        },
        {
          ...rest,
          documents,
          issueDate: new Date(input.issueDate),
          boardApprovalDate: new Date(input.boardApprovalDate),
        },
        {
          action: "safe.imported",
          summary: `${user.name} imported existing SAFEs.`,
        },
      );

      return {
        success: true,
        message: "SAFEs imported for the stakeholder.",
      };
    } catch (error) {
      const ledgerError = ledgerErrorResponse(error);
      if (ledgerError) {
        return { success: false, message: ledgerError.message };
      }
      console.error("Error adding existing SAFEs:", error);
      return {
        success: false,
        message: "Something went wrong.",
      };
    }
  });
