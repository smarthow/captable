import "server-only";

import { effectiveEntries, vestedQuantity } from "@/lib/captable";
import { unvestedOutstanding } from "@/lib/transactions/availability";
import type { HoldingOptionDto, PartyRef } from "@/lib/transactions/dto";
import {
  LEDGER_LOT_PREFIX,
  type SourceHolding,
} from "@/lib/transactions/types";
import type { TPrismaOrTransaction } from "@/server/db";
import { type LedgerContext, snapshotAsOf } from "./ledger-context";

/** A lot a flow can act on, with display data for pickers. */
export interface HoldingRecord extends SourceHolding {
  label: string;
  stakeholder: PartyRef;
  shareClass: PartyRef | null;
  equityPlan: PartyRef | null;
}

const isLedgerLot = (securityId: string) =>
  securityId.startsWith(LEDGER_LOT_PREFIX);

/**
 * Open share and option lots as of `asOf`, from the engine's positions.
 * Outstanding quantities come from `positionsAsOf`; unvested quantities from
 * the lot's vesting terms, with cancellations/repurchases consuming unvested
 * units first. Lots created by ledger entries (transfers) are fully vested.
 */
export async function loadHoldings(
  tx: TPrismaOrTransaction,
  ctx: LedgerContext,
  asOf: Date,
): Promise<HoldingRecord[]> {
  const snapshot = snapshotAsOf(ctx, asOf);
  const positions = snapshot.positions.filter(
    (p) => (p.kind === "SHARE" || p.kind === "OPTION") && p.quantity > 0n,
  );
  if (positions.length === 0) return [];

  const shareIds = positions
    .filter((p) => p.kind === "SHARE" && !p.securityId.includes(":"))
    .map((p) => p.securityId);
  const optionIds = positions
    .filter((p) => p.kind === "OPTION")
    .map((p) => p.securityId);
  const lotEntryIds = positions
    .filter((p) => isLedgerLot(p.securityId))
    .map((p) => p.securityId.slice(LEDGER_LOT_PREFIX.length));

  const [shares, options, lotEntries, stakeholders, classes, plans] =
    await Promise.all([
      tx.share.findMany({
        where: { companyId: ctx.companyId, id: { in: shareIds } },
        select: {
          id: true,
          certificateId: true,
          quantity: true,
          vestingStartDate: true,
          vestingMonths: true,
          cliffMonths: true,
        },
      }),
      tx.option.findMany({
        where: { companyId: ctx.companyId, id: { in: optionIds } },
        select: {
          id: true,
          grantId: true,
          quantity: true,
          vestingStartDate: true,
          vestingMonths: true,
          cliffMonths: true,
          expirationDate: true,
          exercisePrice: true,
          currency: true,
        },
      }),
      tx.securityTransaction.findMany({
        where: { companyId: ctx.companyId, id: { in: lotEntryIds } },
        select: { id: true, certificateNumber: true },
      }),
      tx.stakeholder.findMany({
        where: {
          companyId: ctx.companyId,
          id: { in: [...new Set(positions.map((p) => p.stakeholderId))] },
        },
        select: { id: true, name: true },
      }),
      tx.shareClass.findMany({
        where: { companyId: ctx.companyId },
        select: { id: true, name: true },
      }),
      tx.equityPlan.findMany({
        where: { companyId: ctx.companyId },
        select: { id: true, name: true },
      }),
    ]);

  const byId = <T extends { id: string }>(rows: T[]) =>
    new Map(rows.map((r) => [r.id, r]));
  const shareById = byId(shares);
  const optionById = byId(options);
  const lotById = byId(lotEntries);
  const stakeholderById = byId(stakeholders);
  const classById = byId(classes);
  const planById = byId(plans);

  // Units removed per lot by cancellations and repurchases up to `asOf`.
  const removed = new Map<string, bigint>();
  for (const e of effectiveEntries(ctx.ledger, asOf)) {
    if (e.type !== "CANCELLATION" && e.type !== "REPURCHASE") continue;
    const lot = e.kind === "OPTION" ? e.optionId : e.shareId;
    if (!lot || !e.fromStakeholderId) continue;
    const key = `${e.fromStakeholderId}\u0000${lot}`;
    removed.set(key, (removed.get(key) ?? 0n) + e.quantity);
  }

  const holdings: HoldingRecord[] = [];
  for (const p of positions) {
    const stakeholder = stakeholderById.get(p.stakeholderId);
    if (!stakeholder) continue;
    const removedKey = `${p.stakeholderId}\u0000${p.securityId}`;
    const common = {
      securityId: p.securityId,
      stakeholderId: p.stakeholderId,
      shareClassId: p.shareClassId,
      equityPlanId: p.equityPlanId,
      outstanding: p.quantity,
      currency: p.currency,
      stakeholder,
      shareClass: p.shareClassId ? classById.get(p.shareClassId) ?? null : null,
      equityPlan: p.equityPlanId ? planById.get(p.equityPlanId) ?? null : null,
    };

    if (p.kind === "OPTION") {
      const option = optionById.get(p.securityId);
      if (!option) continue;
      const original = BigInt(option.quantity);
      holdings.push({
        ...common,
        kind: "OPTION",
        certificateNumber: option.grantId,
        label: option.grantId,
        unvestedOutstanding: unvestedOutstanding({
          originalQuantity: original,
          vested: vestedQuantity(
            {
              quantity: original,
              startDate: option.vestingStartDate,
              vestingMonths: option.vestingMonths,
              cliffMonths: option.cliffMonths,
            },
            asOf,
          ),
          removed: removed.get(removedKey) ?? 0n,
          outstanding: p.quantity,
        }),
        expirationDate: option.expirationDate,
        exercisePrice: option.exercisePrice,
        currency: option.currency,
      });
      continue;
    }

    if (p.securityId.includes(":")) {
      // Synthetic engine lots: `tx:<entryId>` (created by a ledger entry,
      // e.g. a transfer) or `investment:<id>` (shares from an investment).
      const lot = isLedgerLot(p.securityId)
        ? lotById.get(p.securityId.slice(LEDGER_LOT_PREFIX.length))
        : undefined;
      const label =
        lot?.certificateNumber ??
        (p.securityId.startsWith("investment:")
          ? "Investment lot"
          : "Ledger lot");
      holdings.push({
        ...common,
        kind: "SHARE",
        certificateNumber: lot?.certificateNumber ?? null,
        label,
        unvestedOutstanding: 0n,
      });
      continue;
    }

    const share = shareById.get(p.securityId);
    if (!share) continue;
    const original = BigInt(share.quantity);
    holdings.push({
      ...common,
      kind: "SHARE",
      certificateNumber: share.certificateId,
      label: share.certificateId,
      unvestedOutstanding: unvestedOutstanding({
        originalQuantity: original,
        vested: vestedQuantity(
          {
            quantity: original,
            startDate: share.vestingStartDate,
            vestingMonths: share.vestingMonths,
            cliffMonths: share.cliffMonths,
          },
          asOf,
        ),
        removed: removed.get(removedKey) ?? 0n,
        outstanding: p.quantity,
      }),
    });
  }

  return holdings;
}

export function toHoldingDto(h: HoldingRecord): HoldingOptionDto {
  return {
    kind: h.kind,
    id: h.securityId,
    label: h.label,
    stakeholder: h.stakeholder,
    shareClass: h.shareClass,
    equityPlan: h.equityPlan,
    outstanding: h.outstanding.toString(),
    vestedOutstanding: (h.outstanding - h.unvestedOutstanding).toString(),
    unvestedOutstanding: h.unvestedOutstanding.toString(),
    currency: h.currency,
    expirationDate: h.expirationDate ?? null,
  };
}
