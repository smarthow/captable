import { generatePublicId } from "@/common/id";
import { assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import { checkMembership } from "@/server/auth";
import {
  securityMutationErrorMessage,
  shareIssuanceInput,
} from "@/server/security-mutation";
import { syncSecurityIssuance } from "@/server/transactions/ledger-writer";
import { withAuth } from "@/trpc/api/trpc";
import { ZodUpdateShareMutationSchema } from "../schema";

class ShareUpdateError extends Error {}

export const updateShareProcedure = withAuth
  .input(ZodUpdateShareMutationSchema)
  .mutation(async ({ ctx, input }) => {
    const { userAgent, requestIp } = ctx;

    try {
      const user = ctx.session.user;
      const documents = input.documents;

      await ctx.db.$transaction(async (tx) => {
        const { companyId } = await checkMembership({
          session: ctx.session,
          tx,
        });
        await assertAuthorized(
          { type: "user", userId: user.id },
          "securities",
          "update",
          companyId,
          { tx },
        );

        // Tenant isolation: never link a share to another company's
        // stakeholder or share class.
        const [stakeholder, shareClass] = await Promise.all([
          tx.stakeholder.findFirst({
            where: { id: input.stakeholderId, companyId },
            select: { id: true },
          }),
          tx.shareClass.findFirst({
            where: { id: input.shareClassId, companyId },
            select: { id: true },
          }),
        ]);

        if (!stakeholder || !shareClass) {
          throw new ShareUpdateError(
            "The selected stakeholder or share class was not found.",
          );
        }

        const data = {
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
        };

        const share = await tx.share.update({
          where: {
            id: input.id,
            companyId,
          },
          data,
        });
        // Mirrors draft issuances; rejects edits to posted ones.
        await syncSecurityIssuance(
          tx,
          shareIssuanceInput(share, {
            companyId,
            actorUserId: user.id,
            requestIp,
            userAgent,
          }),
        );

        // Only attach newly uploaded documents; existing ones are left untouched.
        if (documents.length) {
          const bulkDocuments = documents.map((doc) => ({
            companyId,
            uploaderId: user.memberId,
            publicId: generatePublicId(),
            name: doc.name,
            bucketId: doc.bucketId,
            shareId: share.id,
          }));

          await tx.document.createMany({
            data: bulkDocuments,
            skipDuplicates: true,
          });
        }

        await Audit.create(
          {
            action: "share.updated",
            companyId,
            actor: { type: "user", id: user.id },
            context: {
              userAgent,
              requestIp,
            },
            target: [{ type: "share", id: share.id }],
            summary: `${user.name} updated share for stakeholder ${input.stakeholderId}`,
          },
          tx,
        );
      });

      return {
        success: true,
        message: "🎉 Successfully updated the share",
      };
    } catch (error) {
      if (error instanceof ShareUpdateError) {
        return { success: false, message: error.message };
      }
      const message = securityMutationErrorMessage(error);
      if (message) return { success: false, message };
      console.error("Error updating share: ", error);
      return {
        success: false,
        message:
          "Failed to update the share. Please use a unique Certificate Id.",
      };
    }
  });
