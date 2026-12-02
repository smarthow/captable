import { z } from "zod";
import { ToolError } from "../types";

/**
 * Opaque cursor pagination. Cursors encode the last item's id; clients must
 * treat them as opaque strings.
 */
export const paginationInput = {
  cursor: z
    .string()
    .max(200)
    .optional()
    .describe("Opaque cursor from a previous response's nextCursor."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(25)
    .describe("Maximum number of items to return (1-100, default 25)."),
};

export const nextCursorOutput = z
  .string()
  .nullable()
  .describe(
    "Pass as `cursor` to fetch the next page; null when there are no more items.",
  );

export function encodeCursor(id: string): string {
  return Buffer.from(JSON.stringify({ id }), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string | undefined): string | undefined {
  if (!cursor) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as { id?: unknown };
    if (typeof parsed.id === "string" && parsed.id.length <= 64)
      return parsed.id;
  } catch {
    // fall through
  }
  throw new ToolError("invalid_argument", "Invalid cursor");
}

/**
 * Prisma args for a keyset page ordered by (createdAt, id). Fetches one extra
 * row to know whether another page exists.
 */
export function pageArgs(cursor: string | undefined, limit: number) {
  const id = decodeCursor(cursor);
  return {
    take: limit + 1,
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    ...(id ? { cursor: { id }, skip: 1 } : {}),
  };
}

export function toPage<T extends { id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > limit && last ? encodeCursor(last.id) : null,
  };
}

/** Decimal-safe string for numeric DB values (Float today, Decimal after W3). */
export function num(
  v: { toString(): string } | null | undefined,
): string | null {
  return v == null ? null : v.toString();
}
