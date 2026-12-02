import type { LedgerFilter } from "./schemas";

/**
 * Keyset (cursor) pagination over the ledger, ordered by
 * `effectiveDate DESC, sequence DESC` (sequence is the ledger's monotonic
 * tie-breaker). The cursor is opaque to clients.
 */

export interface LedgerCursor {
  effectiveDate: Date;
  sequence: bigint;
}

export function encodeLedgerCursor(cursor: LedgerCursor): string {
  const raw = JSON.stringify([
    cursor.effectiveDate.toISOString(),
    cursor.sequence.toString(),
  ]);
  return Buffer.from(raw, "utf8").toString("base64url");
}

export function decodeLedgerCursor(value: string): LedgerCursor | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      typeof parsed[0] !== "string" ||
      typeof parsed[1] !== "string" ||
      !/^[0-9]{1,20}$/.test(parsed[1])
    ) {
      return null;
    }
    const effectiveDate = new Date(parsed[0]);
    if (Number.isNaN(effectiveDate.getTime())) return null;
    return { effectiveDate, sequence: BigInt(parsed[1]) };
  } catch {
    return null;
  }
}

export const LEDGER_ORDER_BY = [
  { effectiveDate: "desc" as const },
  { sequence: "desc" as const },
];

/**
 * Prisma `where` for SecurityTransaction. Always scoped to the company; the
 * stakeholder filter matches either side of the entry.
 */
export function buildLedgerWhere(
  companyId: string,
  filter: LedgerFilter | undefined,
  cursor: LedgerCursor | null,
) {
  const and: Record<string, unknown>[] = [{ companyId }];

  if (filter?.types?.length) and.push({ type: { in: filter.types } });
  if (filter?.shareClassId) and.push({ shareClassId: filter.shareClassId });
  if (filter?.equityPlanId) and.push({ equityPlanId: filter.equityPlanId });
  if (filter?.shareId) and.push({ shareId: filter.shareId });
  if (filter?.optionId) and.push({ optionId: filter.optionId });
  if (filter?.stakeholderId) {
    and.push({
      OR: [
        { fromStakeholderId: filter.stakeholderId },
        { toStakeholderId: filter.stakeholderId },
      ],
    });
  }
  if (filter?.from) and.push({ effectiveDate: { gte: filter.from } });
  if (filter?.to) and.push({ effectiveDate: { lte: endOfUtcDay(filter.to) } });

  if (cursor) {
    and.push({
      OR: [
        { effectiveDate: { lt: cursor.effectiveDate } },
        {
          effectiveDate: cursor.effectiveDate,
          sequence: { lt: cursor.sequence },
        },
      ],
    });
  }

  return { AND: and };
}

function endOfUtcDay(date: Date) {
  const d = new Date(date);
  d.setUTCHours(23, 59, 59, 999);
  return d;
}

/**
 * Callers fetch `limit + 1` rows; the extra row only signals another page.
 */
export function toLedgerPage<T extends LedgerCursor>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeLedgerCursor({
            effectiveDate: last.effectiveDate,
            sequence: last.sequence,
          })
        : null,
  };
}
