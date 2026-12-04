import type { Actor } from "@/lib/rbac/authorize";
import type { TPrisma } from "@/server/db";
import type { McpContext } from "./types";

/**
 * Dependencies every shared write service takes, for an MCP connection: the
 * delegated actor (scopes ∩ role, re-checked by authorize() inside the
 * service), the company bound to the token, and audit context that names
 * both the user and the client ("Ana Lima via Claude").
 */
export interface McpServiceDeps {
  db: TPrisma;
  actor: Actor;
  companyId: string;
  request: {
    requestIp: string;
    userAgent: string;
    actorName: string;
    via: string;
  };
}

export async function mcpActorDeps(ctx: McpContext): Promise<McpServiceDeps> {
  const user = await ctx.db.user.findUnique({
    where: { id: ctx.auth.userId },
    select: { name: true, email: true },
  });
  return {
    db: ctx.db as TPrisma,
    actor: {
      type: "delegated",
      userId: ctx.auth.userId,
      clientId: ctx.auth.clientId,
      scopes: ctx.auth.scopes,
    },
    companyId: ctx.auth.companyId,
    request: {
      requestIp: "mcp",
      userAgent: `mcp:${ctx.auth.clientName}`,
      actorName: `${user?.name ?? user?.email ?? "A user"} via ${
        ctx.auth.clientName
      }`,
      via: `mcp:${ctx.auth.clientName}`,
    },
  };
}
