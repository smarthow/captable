import "server-only";

import type { ComplianceEvent } from "@/lib/jurisdictions";
import { type TPrismaOrTransaction, db } from "@/server/db";
import {
  loadLedgerContext,
  packContext,
  snapshotAsOf,
} from "@/server/transactions/ledger-context";

/**
 * Compliance calendar for a company as of a date (83(b) deadlines, Form D,
 * franchise tax, valuation expiry, note maturities, …), computed by the
 * company's jurisdiction pack from the full pack context, including the
 * optional facts in `pack-facts.ts`. Sorted by due date.
 *
 * Callers authorize first (e.g. `assertAuthorized(actor, "company-settings",
 * "read", companyId)`); this function only reads company-scoped data.
 */
export async function getComplianceEvents(
  companyId: string,
  asOf: Date = new Date(),
  { tx = db }: { tx?: TPrismaOrTransaction } = {},
): Promise<ComplianceEvent[]> {
  const ctx = await loadLedgerContext(tx, companyId);
  const pctx = packContext(ctx, snapshotAsOf(ctx, asOf));
  return [...ctx.pack.complianceEvents(pctx)].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
  );
}
