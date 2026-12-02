import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { withIdempotency } from "./idempotency";
import { TOOLS } from "./tools";
import {
  ATTACHMENTS,
  type AttachmentBlock,
  type McpContext,
  type ToolDefinition,
  ToolError,
} from "./types";

export const MCP_SERVER_NAME = "captable";
export const MCP_SERVER_VERSION = "0.1.0";

export const MCP_INSTRUCTIONS = `This server gives access to ONE company's cap table on behalf of the signed-in user.
- Every call is limited to the company chosen at consent and to what the user's current role allows.
- Start with get_company_settings to learn the company, its share classes and equity plans.
- Amounts are decimal strings and share counts are integer strings; never round them.
- List tools are paginated: pass nextCursor back as cursor until it is null.`;

function errorResult(code: string, message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: `${code}: ${message}` }],
  };
}

export async function callTool(
  tool: ToolDefinition,
  ctx: McpContext,
  args: unknown,
): Promise<CallToolResult> {
  // Re-checked on every call: scope may have been narrowed and the role may
  // have changed since the token was issued.
  if (!ctx.auth.scopes.includes(tool.scope)) {
    return errorResult(
      "insufficient_scope",
      `This connection was not granted ${tool.scope}. Reconnect the app and allow it.`,
    );
  }
  if (!(await ctx.can(tool.permission.subject, tool.permission.action))) {
    return errorResult(
      "forbidden",
      `Your role in this company does not allow ${tool.permission.action} on ${tool.permission.subject}.`,
    );
  }
  try {
    const input = tool.input.parse(args ?? {});
    const key = tool.idempotent
      ? (input as { idempotencyKey?: string }).idempotencyKey
      : undefined;
    if (key) {
      // Idempotent writes: the validated output is stored and replayed on a
      // retry with the same key (attachments are not used by write tools).
      const { output, replayed } = await withIdempotency(
        ctx.db,
        { grantId: ctx.auth.grantId, key, toolName: tool.name, input },
        async () => tool.output.parse(await tool.handler(ctx, input)),
      );
      return {
        content: [
          { type: "text", text: JSON.stringify(output) },
          ...(replayed
            ? [
                {
                  type: "text" as const,
                  text: "Replayed: this idempotencyKey was already used for the same request; nothing was written again.",
                },
              ]
            : []),
        ],
        structuredContent: output,
      };
    }
    const raw = await tool.handler(ctx, input);
    const attachments =
      (raw as { [ATTACHMENTS]?: AttachmentBlock[] })[ATTACHMENTS] ?? [];
    const output = tool.output.parse(raw);
    return {
      content: [{ type: "text", text: JSON.stringify(output) }, ...attachments],
      structuredContent: output,
    };
  } catch (e) {
    if (e instanceof ToolError) return errorResult(e.code, e.message);
    console.error(`[mcp] tool ${tool.name} failed`, e);
    return errorResult(
      "internal_error",
      "The tool failed unexpectedly. Try again later.",
    );
  }
}

/**
 * Builds a per-request server (stateless transport). Tools outside the
 * token's scopes are not registered; role checks happen on each call so the
 * model gets an explicit "forbidden" instead of a missing tool.
 */
export function createMcpServer(ctx: McpContext): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { instructions: MCP_INSTRUCTIONS },
  );
  for (const tool of TOOLS) {
    if (!ctx.auth.scopes.includes(tool.scope)) continue;
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: `${tool.description}\n\nRequires scope ${tool.scope}.`,
        inputSchema: tool.input.shape,
        outputSchema: tool.output.shape,
        annotations: { title: tool.title, ...tool.annotations },
      },
      (args: unknown) => callTool(tool, ctx, args),
    );
  }
  return server;
}
