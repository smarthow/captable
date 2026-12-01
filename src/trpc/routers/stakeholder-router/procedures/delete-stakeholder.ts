import { Audit } from "@/server/audit";
import type { TPrismaOrTransaction } from "@/server/db";
import {
  withAccessControl,
  type withAccessControlTrpcContextType,
} from "@/trpc/api/trpc";
import { Prisma } from "@prisma/client";
import {
  type TypeZodDeleteStakeholderMutationSchema,
  ZodDeleteStakeholderMutationSchema,
} from "../schema";

export const deleteStakeholderProcedure = withAccessControl
  .meta({ policies: { stakeholder: { allow: ["delete"] } } })
  .input(ZodDeleteStakeholderMutationSchema)
  .mutation(async (args) => {
    return await deleteStakeholderHandler(args);
  });

export type StakeholderHoldings = {
  shares: number;
  options: number;
  safes: number;
  convertibleNotes: number;
  investments: number;
};

const HOLDING_LABELS: Record<keyof StakeholderHoldings, [string, string]> = {
  shares: ["share certificate", "share certificates"],
  options: ["option grant", "option grants"],
  safes: ["SAFE", "SAFEs"],
  convertibleNotes: ["convertible note", "convertible notes"],
  investments: ["investment", "investments"],
};

export const countStakeholderHoldings = async (
  tx: TPrismaOrTransaction,
  stakeholderId: string,
): Promise<StakeholderHoldings> => {
  const where = { stakeholderId };
  const [shares, options, safes, convertibleNotes, investments] =
    await Promise.all([
      tx.share.count({ where }),
      tx.option.count({ where }),
      tx.safe.count({ where }),
      tx.convertibleNote.count({ where }),
      tx.investment.count({ where }),
    ]);

  return { shares, options, safes, convertibleNotes, investments };
};

/** Human-readable list of what a stakeholder still holds, e.g. "2 share certificates and 1 SAFE". */
export const describeHoldings = (holdings: StakeholderHoldings) => {
  const parts = (Object.keys(HOLDING_LABELS) as (keyof StakeholderHoldings)[])
    .filter((key) => holdings[key] > 0)
    .map((key) => {
      const [singular, plural] = HOLDING_LABELS[key];
      return `${holdings[key]} ${holdings[key] === 1 ? singular : plural}`;
    });

  if (parts.length <= 1) {
    return parts.join("");
  }

  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
};

type DeleteStakeholderResult =
  | { success: true; message: string }
  | {
      success: false;
      code: "NOT_FOUND" | "HAS_SECURITIES" | "UNKNOWN";
      message: string;
      holdings?: StakeholderHoldings;
    };

interface deleteStakeholderHandlerOptions {
  input: TypeZodDeleteStakeholderMutationSchema;
  ctx: Pick<
    Awaited<withAccessControlTrpcContextType>,
    "db" | "session" | "requestIp" | "userAgent" | "membership"
  >;
}

/**
 * Deletes a stakeholder only when it holds no securities.
 *
 * Deletion is intentionally BLOCKED (never cascaded) when the stakeholder
 * still holds any share, option, SAFE, convertible note or investment: those
 * rows are the cap table's source of truth and must be cancelled, transferred
 * or repurchased explicitly first. With `relationMode = "prisma"` the
 * `onDelete: Cascade` relations are emulated by Prisma Client, so this guard
 * is what prevents a silent cascade.
 */
export async function deleteStakeholderHandler({
  ctx: { db, session, requestIp, userAgent, membership },
  input,
}: deleteStakeholderHandlerOptions): Promise<DeleteStakeholderResult> {
  const user = session.user;
  const { companyId } = membership;
  const { id: stakeholderId } = input;

  try {
    return await db.$transaction(
      async (tx): Promise<DeleteStakeholderResult> => {
        // Tenant isolation: resolve the stakeholder within the caller's
        // company before touching any related rows.
        const stakeholder = await tx.stakeholder.findFirst({
          where: { id: stakeholderId, companyId },
          select: { id: true, name: true },
        });

        if (!stakeholder) {
          return {
            success: false,
            code: "NOT_FOUND",
            message: "Stakeholder not found.",
          };
        }

        const holdings = await countStakeholderHoldings(tx, stakeholder.id);
        const held = describeHoldings(holdings);

        if (held) {
          return {
            success: false,
            code: "HAS_SECURITIES",
            holdings,
            message: `Cannot delete ${stakeholder.name}: they still hold ${held}. Cancel, transfer or repurchase these securities before deleting the stakeholder.`,
          };
        }

        // Remove access grants (data room / investor update recipients) that
        // point at this stakeholder; these are not securities.
        await tx.dataRoomRecipient.deleteMany({
          where: { stakeholderId: stakeholder.id },
        });
        await tx.updateRecipient.deleteMany({
          where: { stakeholderId: stakeholder.id },
        });

        await tx.stakeholder.delete({
          where: { id: stakeholder.id, companyId },
        });

        await Audit.create(
          {
            action: "stakeholder.deleted",
            companyId,
            actor: { type: "user", id: user.id },
            context: {
              requestIp,
              userAgent,
            },
            target: [{ type: "stakeholder", id: stakeholder.id }],
            summary: `${user.name} removed stakeholder ${stakeholder.name}`,
          },
          tx,
        );

        return {
          success: true,
          message: "Successfully removed the stakeholder",
        };
      },
      // Prevent a concurrent issuance from slipping in between the holdings
      // check and the delete.
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (err) {
    console.error(err);
    return {
      success: false,
      code: "UNKNOWN",
      message: "Oops, something went wrong while removing the stakeholder.",
    };
  }
}
