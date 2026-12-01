import { Audit } from "@/server/audit";
import { revokeGrant } from "@/server/oauth/tokens";
import { createTRPCRouter, withAuth } from "@/trpc/api/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

/**
 * Settings › Connected apps: the signed-in user's own OAuth grants across all
 * companies. Users can always see and revoke what they granted, regardless of
 * their role, so this is scoped by userId rather than by RBAC subject.
 */
export const oauthGrantRouter = createTRPCRouter({
  list: withAuth.query(async ({ ctx }) => {
    const grants = await ctx.db.oAuthGrant.findMany({
      where: { userId: ctx.session.user.id, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        scopes: true,
        companyId: true,
        createdAt: true,
        lastUsedAt: true,
        client: {
          select: {
            clientName: true,
            clientUri: true,
            clientId: true,
            registrationType: true,
          },
        },
      },
    });

    const companies = await ctx.db.company.findMany({
      where: {
        id: { in: Array.from(new Set(grants.map((g) => g.companyId))) },
      },
      select: { id: true, name: true },
    });
    const companyName = new Map(companies.map((c) => [c.id, c.name]));

    return grants.map((g) => ({
      id: g.id,
      clientName: g.client.clientName,
      clientUri: g.client.clientUri,
      publisher:
        g.client.registrationType === "METADATA_DOCUMENT"
          ? new URL(g.client.clientId).host
          : null,
      companyName: companyName.get(g.companyId) ?? "Unknown company",
      scopes: g.scopes,
      createdAt: g.createdAt,
      lastUsedAt: g.lastUsedAt,
    }));
  }),

  revoke: withAuth
    .input(z.object({ grantId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { db, session, requestIp, userAgent } = ctx;
      const grant = await db.oAuthGrant.findFirst({
        where: { id: input.grantId, userId: session.user.id, revokedAt: null },
        select: {
          id: true,
          companyId: true,
          client: { select: { clientName: true } },
        },
      });
      if (!grant) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Connected app not found",
        });
      }

      await db.$transaction(async (tx) => {
        await revokeGrant(tx, grant.id);
        await Audit.create(
          {
            action: "oauthGrant.revoked",
            companyId: grant.companyId,
            actor: { type: "user", id: session.user.id },
            context: { requestIp, userAgent },
            target: [{ type: "oauthGrant", id: grant.id }],
            summary: `${session.user.name ?? session.user.email} disconnected ${
              grant.client.clientName
            }`,
          },
          tx,
        );
      });

      return {
        success: true,
        message: `${grant.client.clientName} was disconnected`,
      };
    }),
});
