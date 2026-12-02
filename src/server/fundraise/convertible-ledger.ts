/**
 * Which ledger posting a convertible note status change implies. The posting
 * itself is done by the Transactions ledger writer
 * (`@/server/transactions/ledger-writer`), inside the same DB transaction that
 * updates the note.
 */
import type { ConvertibleNoteStatus } from "@/lib/captable/convertible-note";

/**
 * - `ISSUE`: first activation (DRAFT/PENDING → ACTIVE) records the note as
 *   outstanding (ISSUANCE, quantity 0, amount = principal) at its issue date.
 * - `CLOSE`: an issued note (ACTIVE/EXPIRED) that is repaid or cancelled is
 *   closed with a CANCELLATION.
 * - `null`: no posting. Cancelling a never-issued note and maturity changes
 *   (ACTIVE ↔ EXPIRED) don't touch the ledger; conversion has its own flow.
 */
export type NoteLedgerAction = "ISSUE" | "CLOSE" | null;

export function ledgerActionForTransition(
  from: ConvertibleNoteStatus,
  to: ConvertibleNoteStatus,
): NoteLedgerAction {
  const wasIssued = from === "ACTIVE" || from === "EXPIRED";
  if (to === "ACTIVE" && !wasIssued) return "ISSUE";
  if ((to === "REPAID" || to === "CANCELLED") && wasIssued) return "CLOSE";
  return null;
}
