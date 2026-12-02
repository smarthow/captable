import "server-only";

import { LedgerWriteError } from "@/server/transactions/ledger-writer";
import { TRPCError } from "@trpc/server";

/**
 * Runs a ledger write from the Transactions writer and maps its validation
 * failures (engine replay, pack rules, authorized shares) to a client-facing
 * BAD_REQUEST. The error still propagates, so the caller's DB transaction
 * rolls back and the note and ledger never diverge.
 */
export async function withLedgerErrors<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof LedgerWriteError) {
      throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
    }
    throw error;
  }
}
