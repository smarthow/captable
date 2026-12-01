import "server-only";

import {
  ForbiddenError,
  type TAuthorizeAction,
  assertAuthorized,
} from "@/lib/rbac/authorize";
import type { TPrismaOrTransaction } from "@/server/db";
import { TRPCError } from "@trpc/server";

/**
 * Authorizes the signed-in user on the `fundraise` subject for their active
 * company through the contract's single `authorize` entry point. Pass `tx`
 * for mutations so the check and the write share one transaction.
 */
export async function authorizeFundraise(
  session: { user: { id: string; companyId: string } },
  action: TAuthorizeAction,
  tx?: TPrismaOrTransaction,
) {
  try {
    return await assertAuthorized(
      { type: "user", userId: session.user.id },
      "fundraise",
      action,
      session.user.companyId,
      { tx },
    );
  } catch (error) {
    if (error instanceof ForbiddenError) {
      throw new TRPCError({ code: "FORBIDDEN", message: error.message });
    }
    throw error;
  }
}
