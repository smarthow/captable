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
 * The key is reserved before the write, so concurrent retries never write
 * twice. If the process dies after the write but before storing the result,
 * the reservation is treated as abandoned after STALE_RESERVATION_MS and a
 * retry runs the write again; draft writes make that harmless (a duplicate
 * draft is visible and deletable in the app). A replay returns the stored
 * result even if the object was later changed or deleted in the app.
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

/** A reservation older than this is treated as abandoned (crashed request). */
export const STALE_RESERVATION_MS = 5 * 60 * 1000;

export interface IdempotentResult<T> {
  output: T;
  /** True when the stored result of an earlier call was returned. */
  replayed: boolean;
}

/**
 * Runs `run` at most once per (grant, key). The key is RESERVED before the
 * write (a row with no response yet), so concurrent retries cannot both
 * write: the second one sees the reservation and gets `conflict` ("still in
 * progress") until the first stores its result, after which it is replayed.
 * A failed write deletes its reservation so the client can retry.
 */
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

  const reserve = () =>
    db.mcpIdempotencyKey.create({
      data: {
        grantId: args.grantId,
        key: args.key,
        toolName: args.toolName,
        requestHash: hash,
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      },
      select: { id: true },
    });

  let reservation: { id: string } | null = null;
  for (let attempt = 0; attempt < 2 && !reservation; attempt++) {
    try {
      reservation = await reserve();
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const row = await db.mcpIdempotencyKey.findUnique({ where });
      if (!row) continue; // deleted in between: try to reserve again
      const expired = row.expiresAt <= now;
      const abandoned =
        !row.completedAt &&
        now.getTime() - row.createdAt.getTime() > STALE_RESERVATION_MS;
      if (expired || abandoned) {
        // Lazy cleanup: free the key and reserve it again.
        await db.mcpIdempotencyKey.deleteMany({ where: { id: row.id } });
        continue;
      }
      if (row.toolName !== args.toolName || row.requestHash !== hash) {
        throw new ToolError(
          "conflict",
          "idempotencyKey was already used with different arguments; use a new key for a different write",
        );
      }
      if (!row.completedAt) {
        throw new ToolError(
          "conflict",
          "A request with this idempotencyKey is still in progress; retry shortly",
        );
      }
      return { output: row.response as T, replayed: true };
    }
  }
  if (!reservation) {
    throw new ToolError(
      "conflict",
      "Could not reserve the idempotencyKey; retry shortly",
    );
  }

  let output: T;
  try {
    output = await run();
  } catch (e) {
    // Free the key so the client can retry a failed write.
    await db.mcpIdempotencyKey.deleteMany({ where: { id: reservation.id } });
    throw e;
  }

  await db.mcpIdempotencyKey.update({
    where: { id: reservation.id },
    data: {
      response: output as Prisma.InputJsonValue,
      completedAt: new Date(),
    },
  });
  // Delete-on-write cleanup of expired keys (indexed on expiresAt).
  await db.mcpIdempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } });

  return { output, replayed: false };
}
