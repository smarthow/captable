import { generatePublicId } from "@/common/id";
import { assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import { checkMembership } from "@/server/auth";
import {
  safeIssuanceInput,
  securityMutationErrorMessage,
} from "@/server/security-mutation";
import { syncSecurityIssuance } from "@/server/transactions/ledger-writer";
import { withAuth } from "@/trpc/api/trpc";
import { ZodAddExistingSafeMutationSchema } from "../schema";

export const addExistingSafeProcedure = withAuth
  .input(ZodAddExistingSafeMutationSchema)
  .mutation(async ({ ctx, input }) => {
    const { userAgent, requestIp, session } = ctx;
    const user = ctx.session.user;
    const { documents, ...rest } = input;

    try {
      await ctx.db.$transaction(async (tx) => {
        const { companyId, memberId } = await checkMembership({ session, tx });
        await assertAuthorized(
          { type: "user", userId: user.id },
          "securities",
          "create",
          companyId,
          { tx },
        );

        const safe = await tx.safe.create({
          data: {
            publicId: generatePublicId(),
            companyId,
            ...rest,
            issueDate: new Date(input.issueDate),
            boardApprovalDate: new Date(input.boardApprovalDate),
          },
        });
        await syncSecurityIssuance(
          tx,
          safeIssuanceInput(safe, {
            companyId,
            actorUserId: user.id,
            requestIp,
            userAgent,
          }),
        );

        const bulkDocuments = documents.map((doc) => ({
          companyId,
          uploaderId: memberId,
          publicId: generatePublicId(),
          name: doc.name,
          bucketId: doc.bucketId,
          safeId: safe.id,
        }));

        await tx.document.createMany({
          data: bulkDocuments,
          skipDuplicates: true,
        });

        await Audit.create(
          {
            action: "safe.imported",
            companyId,
            actor: { type: "user", id: user.id },
            context: {
              userAgent,
              requestIp,
            },
            target: [{ type: "company", id: companyId }],
            summary: `${user.name} imported existing SAFEs.`,
          },
          tx,
        );
      });

      return {
        success: true,
        message: "SAFEs imported for the stakeholder.",
      };
    } catch (error) {
      const message = securityMutationErrorMessage(error);
      if (message) return { success: false, message };
      console.error("Error adding existing SAFEs:", error);
      return {
        success: false,
        message: "Something went wrong.",
      };
    }
  });
