import { assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import { checkMembership } from "@/server/auth";
import {
  ledgerErrorResponse,
  removeSecurityLedger,
} from "@/server/transactions/issuance-sync";
import { withAuth, type withAuthTrpcContextType } from "@/trpc/api/trpc";
import {
  type TypeZodDeleteSafesMutationSchema,
  ZodDeleteSafesMutationSchema,
} from "../schema";

export const deleteSafeProcedure = withAuth
  .input(ZodDeleteSafesMutationSchema)
  .mutation(async (args) => {
    return await deleteSafeHandler(args);
  });

interface deleteSafeHandlerOptions {
  input: TypeZodDeleteSafesMutationSchema;
  ctx: withAuthTrpcContextType;
}

export async function deleteSafeHandler({
  ctx: { db, session, requestIp, userAgent },
  input,
}: deleteSafeHandlerOptions) {
  const user = session.user;
  const { safeId } = input;
  try {
    await db.$transaction(async (tx) => {
      const { companyId } = await checkMembership({ tx, session });

      await assertAuthorized(
        { type: "user", userId: session.user.id },
        "securities",
        "delete",
        companyId,
        { tx },
      );
      // Only non-posted ledger rows can go; posted history must be cancelled.
      await removeSecurityLedger(tx, companyId, { safeId: safeId });

      const safe = await tx.safe.delete({
        where: {
          id: safeId,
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
          action: "safe.deleted",
          companyId,
          actor: { type: "user", id: session.user.id },
          context: {
            requestIp,
            userAgent,
          },
          target: [{ type: "company", id: companyId }],
          summary: `${user.name} deleted safe agreement of stakholder ${safe.stakeholder.name}`,
        },
        tx,
      );
    });

    return { success: true };
  } catch (err) {
    const ledgerError = ledgerErrorResponse(err);
    if (ledgerError) {
      return { success: false, message: ledgerError.message };
    }
    console.error(err);
    return {
      success: false,
      message: "Oops, something went wrong while deleting option.",
    };
  }
}
