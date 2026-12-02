import { createHash } from "node:crypto";
import type { TPrismaOrTransaction } from "@/server/db";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { ToolError } from "./types";

/**
 * Idempotency keys for MCP write tools. A client that retries a write (e.g.
 * after a timeout) with the same key gets the stored result instead of a
 * second side effect. Keys are scoped to the OAuth grant (one user, one
 * company, one client) and expire after 24 hours.
 *
 * Note: the side effect and the stored result are not one transaction. If
 * the process dies between them, a retry runs the write again. Draft writes
 * are designed to make that harmless (a duplicate draft is visible and
 * deletable in the app).
 */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export const idempotencyKeyInput = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/, "Use 8-128 chars of A-Z a-z 0-9 . _ : -")
  .optional()
  .describe(
    "Optional. Retrying with the same key within 24 h returns the first result instead of writing again; reusing a key with different arguments is rejected (conflict). Use a fresh random key per intended write.",
  );

/** JSON with object keys sorted, so equal arguments hash equally. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function requestHash(toolName: string, args: Record<string, unknown>) {
  const { idempotencyKey: _ignored, ...rest } = args;
  return createHash("sha256")
    .update(`${toolName}\n${canonicalJson(rest)}`)
    .digest("hex");
}

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" &&
  e !== null &&
  (e as { code?: string }).code === "P2002";

export interface IdempotentResult<T> {
  output: T;
  /** True when the stored result of an earlier call was returned. */
  replayed: boolean;
}

export async function withIdempotency<T>(
  db: TPrismaOrTransaction,
  args: {
    grantId: string;
    key: string;
    toolName: string;
    input: Record<string, unknown>;
    now?: Date;
  },
  run: () => Promise<T>,
): Promise<IdempotentResult<T>> {
  const now = args.now ?? new Date();
  const hash = requestHash(args.toolName, args.input);
  const where = { grantId_key: { grantId: args.grantId, key: args.key } };

  const replay = (row: {
    toolName: string;
    requestHash: string;
    response: unknown;
  }) => {
    if (row.toolName !== args.toolName || row.requestHash !== hash) {
      throw new ToolError(
        "conflict",
        "idempotencyKey was already used with different arguments; use a new key for a different write",
      );
    }
    return { output: row.response as T, replayed: true };
  };

  const existing = await db.mcpIdempotencyKey.findUnique({ where });
  if (existing) {
    if (existing.expiresAt > now) return replay(existing);
    // Lazy cleanup: an expired key is free to be reused.
    await db.mcpIdempotencyKey.deleteMany({ where: { id: existing.id } });
  }

  const output = await run();

  try {
    await db.mcpIdempotencyKey.create({
      data: {
        grantId: args.grantId,
        key: args.key,
        toolName: args.toolName,
        requestHash: hash,
        response: output as Prisma.InputJsonValue,
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      },
    });
  } catch (e) {
    // A concurrent call with the same key won the race: return its result
    // (or reject if it was for different arguments).
    if (!isUniqueViolation(e)) throw e;
    const winner = await db.mcpIdempotencyKey.findUnique({ where });
    if (winner) return replay(winner);
    throw e;
  }
  // Delete-on-write cleanup of expired keys (indexed on expiresAt).
  await db.mcpIdempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } });

  return { output, replayed: false };
}
