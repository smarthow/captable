import { Decimal } from "@/lib/captable/decimal";
import type {
  ConvertibleInstrument,
  ProFormaRoundInput,
  ProFormaRoundResult,
} from "@/lib/captable/types";
import { parseDecimalInput } from "./money";
import type { TModelRound } from "./schema";
import type { PackWarningView, ProFormaRowView, ProFormaView } from "./types";

/**
 * Pre-round capitalization the modeler starts from, built by the server from
 * the ledger (engine positions as-of) and the outstanding convertibles.
 */
export type PreRoundCapitalization = {
  asOf: Date;
  currency: string;
  /** Issued shares + outstanding grants per holder (no convertibles, no pool). */
  holders: ReadonlyArray<{
    stakeholderId: string;
    label: string;
    shares: bigint;
  }>;
  /** Unallocated pool before the round. */
  availablePool: bigint;
  convertibles: readonly ConvertibleInstrument[];
  /** Display label per stakeholder id (holders, convertible holders, investors). */
  stakeholderNames: Readonly<Record<string, string>>;
};

export const UNALLOCATED_INVESTOR_ID = "__unallocated_new_money__";
export const NEW_INVESTOR_PREFIX = "__new_investor__:";

export class ProFormaInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProFormaInputError";
  }
}

/** Maps modeler input + capitalization to the engine's input. */
export function toProFormaInput(
  model: TModelRound,
  cap: PreRoundCapitalization,
): ProFormaRoundInput {
  const newMoney = parseDecimalInput(model.newMoney);

  const investments = model.investors.map((inv, i) => ({
    stakeholderId:
      inv.stakeholderId ?? `${NEW_INVESTOR_PREFIX}${i}:${inv.label}`,
    amount: parseDecimalInput(inv.amount),
  }));

  if (
    new Set(investments.map((i) => i.stakeholderId)).size !== investments.length
  ) {
    throw new ProFormaInputError(
      "An investor is listed twice; combine the amounts instead",
    );
  }

  const allocated = investments.reduce(
    (sum, i) => sum.add(i.amount),
    new Decimal(0),
  );
  if (allocated.gt(newMoney)) {
    throw new ProFormaInputError(
      "Investor allocations exceed the new money of the round",
    );
  }
  const unallocated = newMoney.sub(allocated);
  if (unallocated.gt(0)) {
    investments.push({
      stakeholderId: UNALLOCATED_INVESTOR_ID,
      amount: unallocated,
    });
  }

  const targetPoolPct = parseDecimalInput(model.targetPostPoolPct);

  return {
    roundDate: model.asOf ?? cap.asOf,
    currency: cap.currency,
    preMoneyValuation: parseDecimalInput(model.preMoneyValuation),
    investments,
    existingSharesAndGrants: cap.holders.reduce((s, h) => s + h.shares, 0n),
    existingHoldings: cap.holders.map((h) => ({
      stakeholderId: h.stakeholderId,
      shares: h.shares,
    })),
    existingAvailablePool: cap.availablePool,
    // 0 means "no pool target": keep the current pool as is.
    targetPoolPct: targetPoolPct.gt(0) ? targetPoolPct : null,
    convertibles: model.convertOutstanding ? cap.convertibles : [],
  };
}

export type OwnershipFractions = (
  holdings: ReadonlyMap<string, bigint>,
  scale?: number,
) => Map<string, Decimal>;

/** Maps the engine result into the serializable modeler view. */
export function toProFormaView({
  model,
  cap,
  result,
  ownershipFractions,
  warnings = [],
}: {
  model: TModelRound;
  cap: PreRoundCapitalization;
  result: ProFormaRoundResult;
  ownershipFractions: OwnershipFractions;
  warnings?: PackWarningView[];
}): ProFormaView {
  const name = (id: string) => cap.stakeholderNames[id] ?? id;
  const newInvestorLabel = (id: string) => {
    if (id === UNALLOCATED_INVESTOR_ID) return "New investors (unallocated)";
    if (id.startsWith(NEW_INVESTOR_PREFIX)) {
      return id.slice(id.indexOf(":", NEW_INVESTOR_PREFIX.length) + 1);
    }
    return name(id);
  };

  type Row = Omit<
    ProFormaRowView,
    "prePct" | "postPct" | "preShares" | "postShares"
  > & {
    pre: bigint;
    post: bigint;
  };

  const rows: Row[] = [
    ...cap.holders.map((h) => ({
      key: `holder:${h.stakeholderId}`,
      label: h.label,
      kind: "existing" as const,
      pre: h.shares,
      post: h.shares,
    })),
    {
      key: "pool",
      label: "Unallocated option pool",
      kind: "pool" as const,
      pre: cap.availablePool,
      post: result.postMoneyAvailablePool,
    },
    ...result.conversions.map((c) => ({
      key: `converted:${c.instrumentId}`,
      label: `${name(c.stakeholderId)} (${c.priceBasis
        .toLowerCase()
        .replace("_", " ")} price)`,
      kind: "converted" as const,
      pre: 0n,
      post: c.shares,
    })),
    ...result.newInvestorShares.map((n) => ({
      key: `new:${n.stakeholderId}`,
      label: newInvestorLabel(n.stakeholderId),
      kind: "new-investor" as const,
      pre: 0n,
      post: n.shares,
    })),
  ];

  const pre = ownershipFractions(
    new Map(rows.filter((r) => r.pre > 0n).map((r) => [r.key, r.pre])),
  );
  const post = ownershipFractions(
    new Map(rows.filter((r) => r.post > 0n).map((r) => [r.key, r.post])),
  );

  const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
  const preTotal = sum(rows.map((r) => r.pre));
  const postTotal = sum(rows.map((r) => r.post));
  const unallocated = result.newInvestorShares.find(
    (n) => n.stakeholderId === UNALLOCATED_INVESTOR_ID,
  );

  return {
    currency: cap.currency,
    pricePerShare: result.pricePerShare.toFixed(),
    preMoneyValuation: parseDecimalInput(model.preMoneyValuation).toFixed(),
    newMoney: parseDecimalInput(model.newMoney).toFixed(),
    postMoneyValuation: result.postMoneyValuation.toFixed(),
    preRoundFullyDiluted: preTotal.toString(),
    postRoundFullyDiluted: postTotal.toString(),
    poolTopUpShares: result.poolIncrease.toString(),
    newMoneyShares: sum(
      result.newInvestorShares.map((n) => n.shares),
    ).toString(),
    conversionShares: sum(result.conversions.map((c) => c.shares)).toString(),
    unallocatedNewMoney: unallocated ? unallocated.amount.toFixed() : "0",
    rows: rows.map((r) => ({
      key: r.key,
      label: r.label,
      kind: r.kind,
      preShares: r.pre.toString(),
      postShares: r.post.toString(),
      prePct: (pre.get(r.key) ?? new Decimal(0)).toFixed(),
      postPct: (post.get(r.key) ?? new Decimal(0)).toFixed(),
    })),
    assumptions: [
      ...result.assumptions,
      ...result.conversions.flatMap((c) => c.assumptions),
    ].filter((a, i, all) => all.indexOf(a) === i),
    warnings,
  };
}
