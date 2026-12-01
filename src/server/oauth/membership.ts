import type { TPrismaOrTransaction } from "@/server/db";

/**
 * The member record that backs an OAuth grant. A grant is only usable while
 * the user is an ACTIVE member of the company the grant is bound to.
 */
export async function findActiveMembership(
  db: TPrismaOrTransaction,
  userId: string,
  companyId: string,
) {
  return db.member.findFirst({
    where: { userId, companyId, status: "ACTIVE", isOnboarded: true },
    select: {
      id: true,
      userId: true,
      companyId: true,
      role: true,
      customRoleId: true,
    },
  });
}

export type ActiveMembership = NonNullable<
  Awaited<ReturnType<typeof findActiveMembership>>
>;
