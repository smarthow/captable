import type { OAuthScope } from "@/lib/oauth/scopes";
import type { TPrismaOrTransaction } from "@/server/db";
import type { VerifiedAccessToken } from "@/server/oauth/tokens";
import type { z } from "zod";
import type { Authorizer, McpAction, McpSubject } from "./authorize-adapter";

export interface McpContext {
  db: TPrismaOrTransaction;
  auth: VerifiedAccessToken;
  /** The member's CURRENT role in auth.companyId, re-evaluated on every call. */
  can: Authorizer;
  /** App origin (the OAuth issuer), for deep links such as review URLs. */
  appUrl: string;
}

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** Thrown by handlers for expected, user-facing failures (not found, …). */
export class ToolError extends Error {
  constructor(
    readonly code: "not_found" | "forbidden" | "invalid_argument" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}

export interface ToolExample<I, O> {
  title: string;
  input: I;
  /** Abbreviated expected output, used in docs and executed as a doc test. */
  output: O;
}

export interface ToolDefinition<
  I extends z.AnyZodObject = z.AnyZodObject,
  O extends z.AnyZodObject = z.AnyZodObject,
> {
  name: string;
  title: string;
  description: string;
  /** OAuth scope the token must carry. */
  scope: OAuthScope;
  /**
   * RBAC permission the member's role must grant. Must be the subject/action
   * the scope maps to under the shared scope grammar
   * (`<subject>:<read|write>`, `stakeholders` → `stakeholder`, write = create|update|delete).
   */
  permission: { subject: McpSubject; action: McpAction };
  annotations: ToolAnnotations;
  /** Human-readable side effects, rendered in the reference docs. */
  sideEffects: string;
  input: I;
  output: O;
  examples: ToolExample<z.input<I>, Partial<z.infer<O>>>[];
  /**
   * Honors an optional `idempotencyKey` argument (the input schema must
   * declare it): a retry with the same key replays the stored result.
   */
  idempotent?: boolean;
  handler: (ctx: McpContext, input: z.infer<I>) => Promise<z.infer<O>>;
}

export function defineTool<I extends z.AnyZodObject, O extends z.AnyZodObject>(
  def: ToolDefinition<I, O>,
): ToolDefinition<I, O> {
  return def;
}

/**
 * Extra MCP content blocks a handler can attach to its result (e.g. a
 * generated report file). Stored under a symbol so it never reaches the
 * outputSchema-validated `structuredContent`.
 */
export const ATTACHMENTS = Symbol("mcp.attachments");

export type AttachmentBlock =
  | {
      type: "resource";
      resource: { uri: string; mimeType: string; text: string };
    }
  | {
      type: "resource";
      resource: { uri: string; mimeType: string; blob: string };
    };

export function withAttachments<T extends object>(
  output: T,
  attachments: AttachmentBlock[],
): T {
  return Object.assign(output, { [ATTACHMENTS]: attachments });
}

export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/**
 * Creates a draft (scenario, draft security…) that does not change the cap
 * table until a human commits it in the app. Repeating the call creates
 * another draft, so it is not idempotent.
 */
export const CREATES_DRAFT: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** Deletes a draft. Destructive, but repeating it has the same end state. */
export const DELETES_DRAFT: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};
