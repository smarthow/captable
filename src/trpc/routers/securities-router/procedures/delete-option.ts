import { assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import { checkMembership } from "@/server/auth";
import { securityMutationErrorMessage } from "@/server/security-mutation";
import { removeSecurityIssuance } from "@/server/transactions/ledger-writer";
import { withAuth, type withAuthTrpcContextType } from "@/trpc/api/trpc";
import {
  type TypeZodDeleteOptionMutationSchema,
  ZodDeleteOptionMutationSchema,
} from "../schema";

export const deleteOptionProcedure = withAuth
  .input(ZodDeleteOptionMutationSchema)
  .mutation(async (args) => {
    return await deleteOptionHandler(args);
  });

interface deleteOptionHandlerOptions {
  input: TypeZodDeleteOptionMutationSchema;
  ctx: withAuthTrpcContextType;
}

export async function deleteOptionHandler({
  ctx: { db, session, requestIp, userAgent },
  input,
}: deleteOptionHandlerOptions) {
  const user = session.user;
  const { optionId } = input;
  try {
    await db.$transaction(async (tx) => {
      const { companyId } = await checkMembership({ session, tx });

      await assertAuthorized(
        { type: "user", userId: session.user.id },
        "securities",
        "delete",
        companyId,
        { tx },
      );
      // Only non-posted ledger rows can go; posted history must be cancelled.
      await removeSecurityIssuance(tx, {
        companyId,
        actorUserId: session.user.id,
        requestIp,
        userAgent,
        kind: "OPTION",
        sourceId: optionId,
      });

      const option = await tx.option.delete({
        where: {
          id: optionId,
          companyId,
        },
        select: {
          id: true,
          stakeholder: {
            select: {
              id: true,
              name: true,
            },
          },
          company: {
            select: {
              name: true,
            },
          },
        },
      });

      await Audit.create(
        {
          action: "option.deleted",
          companyId: user.companyId,
          actor: { type: "user", id: session.user.id },
          context: {
            requestIp,
            userAgent,
          },
          target: [{ type: "option", id: option.id }],
          summary: `${user.name} deleted stock option of stakholder ${option.stakeholder.name}`,
        },
        tx,
      );
    });

    return { success: true };
  } catch (err) {
    const message = securityMutationErrorMessage(err);
    if (message) return { success: false, message };
    console.error(err);
    return {
      success: false,
      message: "Oops, something went wrong while deleting option.",
    };
  }
}
