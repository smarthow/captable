import { CorporateStructureError } from "@/lib/corporate-structure/schema";

/** Prisma P2034: transaction failed due to a write conflict or deadlock. */
export const isSerializationFailure = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === "P2034";

/**
 * Runs a SERIALIZABLE transaction, retrying serialization failures; after
 * `attempts` it fails with a typed, localized conflict error.
 */
export async function runSerializable<T>(
  run: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!isSerializationFailure(error)) throw error;
      if (attempt >= attempts) {
        throw new CorporateStructureError("corporateStructure.error.conflict");
      }
    }
  }
}
