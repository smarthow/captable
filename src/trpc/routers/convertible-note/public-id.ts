import { Prisma } from "@prisma/client";

const PREFIX = "CN-";
const PATTERN = /^CN-(\d+)$/;

/**
 * Next `CN-NN` id after the highest existing one. Deleted notes leave gaps,
 * which are never reused, so the id cannot collide with
 * `@@unique([publicId, companyId])` the way `count + 1` would.
 */
export function nextNotePublicIdFrom(existing: readonly string[]): string {
  let max = 0;
  for (const id of existing) {
    const match = PATTERN.exec(id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${PREFIX}${String(max + 1).padStart(2, "0")}`;
}

/** True when `error` is a unique-constraint violation on `publicId`. */
export function isPublicIdConflict(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return false;
  }
  const target = error.meta?.target;
  const fields = Array.isArray(target) ? target : [String(target ?? "")];
  return fields.some((f) => String(f).includes("publicId"));
}

/**
 * Runs `create` and retries when a concurrent create took the same public id.
 * `create` must run its own DB transaction: a failed INSERT aborts the
 * Postgres transaction, so each attempt starts a fresh one.
 */
export async function withPublicIdRetry<T>(
  create: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await create();
    } catch (error) {
      if (attempt >= attempts || !isPublicIdConflict(error)) throw error;
    }
  }
}
