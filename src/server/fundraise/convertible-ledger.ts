/**
 * Which ledger posting a convertible note status change implies. The posting
 * itself is done by the Transactions ledger writer
 * (`@/server/transactions/ledger-writer`), inside the same DB transaction that
 * updates the note.
 */
import type { ConvertibleNoteStatus } from "@/lib/captable/convertible-note";
import { Prisma } from "@prisma/client";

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

/** Fields recorded by the ledger ISSUANCE when a note is activated. */
export const LEDGER_LOCKED_FIELDS = [
  "stakeholderId",
  "capital",
  "currency",
  "issueDate",
] as const;
export type LedgerLockedField = (typeof LEDGER_LOCKED_FIELDS)[number];

export interface LedgerLockedValues {
  stakeholderId: string;
  capital: { toString(): string };
  currency: string;
  issueDate: Date;
}

/** A note is in the ledger from its first activation until it is closed. */
export function isPostedToLedger(status: ConvertibleNoteStatus): boolean {
  return status === "ACTIVE" || status === "EXPIRED";
}

const sameDay = (a: Date, b: Date) =>
  a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

/**
 * Ledger-recorded fields that an edit would change on a posted note. Editing
 * them would desync the ledger (the position is keyed by holder + note, and
 * principal / currency / issue date were posted at activation), so such
 * corrections must go through the ledger instead (cancel and re-issue).
 * Returns [] for notes not yet posted (DRAFT / PENDING).
 */
export function ledgerLockedChanges(
  status: ConvertibleNoteStatus,
  current: LedgerLockedValues,
  next: LedgerLockedValues,
): LedgerLockedField[] {
  if (!isPostedToLedger(status)) return [];
  const changed: LedgerLockedField[] = [];
  if (current.stakeholderId !== next.stakeholderId)
    changed.push("stakeholderId");
  if (
    !new Prisma.Decimal(current.capital.toString()).equals(
      next.capital.toString(),
    )
  ) {
    changed.push("capital");
  }
  if (current.currency !== next.currency) changed.push("currency");
  if (!sameDay(current.issueDate, next.issueDate)) changed.push("issueDate");
  return changed;
}
