import {
  Decimal,
  ONE,
  bigintToDecimal,
  floorToBigInt,
  toDecimal,
  toDecimalOrNull,
} from "./decimal";
import type {
  ConversionContext,
  ConversionResult,
  ConvertibleInstrument,
  InterestCompounding,
  InterestTerms,
} from "./types";

const DAY_MS = 86_400_000;
const PERIODS_PER_YEAR: Record<Exclude<InterestCompounding, "CONTINUOUSLY">, number> = {
  DAILY: 365,
  MONTHLY: 12,
  SEMI_ANNUALLY: 2,
  ANNUALLY: 1,
};

/**
 * Interest accrued on `principal` from `from` to `to` using ACT/365 whole days.
 * SIMPLE: P·r·t. COMPOUND: P·((1 + r/n)^(n·t) − 1), or P·(e^(r·t) − 1) when
 * compounding continuously. Returns 0 when `to <= from`.
 */
export function accruedInterest(
  principal: Decimal,
  terms: InterestTerms,
  from: Date,
  to: Date,
): Decimal {
  const days = Math.floor((to.getTime() - from.getTime()) / DAY_MS);
  if (days <= 0) return new Decimal(0);
  const years = new Decimal(days).div(365);
  const rate = toDecimal(terms.rate);
  const p = toDecimal(principal);

  if (terms.method === "SIMPLE") return p.mul(rate).mul(years);

  const compounding = terms.compounding ?? "ANNUALLY";
  if (compounding === "CONTINUOUSLY") {
    return p.mul(rate.mul(years).exp().minus(1));
  }
  const n = PERIODS_PER_YEAR[compounding];
  return p.mul(ONE.plus(rate.div(n)).pow(years.mul(n)).minus(1));
}

/** Re-wrap every decimal so foreign decimal.js copies (e.g. Prisma's) are safe to use. */
export function normalizeInstrument(c: ConvertibleInstrument): ConvertibleInstrument {
  return {
    ...c,
    principal: toDecimal(c.principal),
    valuationCap: toDecimalOrNull(c.valuationCap),
    discountRate: toDecimalOrNull(c.discountRate),
    interest: c.interest ? { ...c.interest, rate: toDecimal(c.interest.rate) } : null,
  };
}

/**
 * Resolve MFN terms: the holder may adopt the best cap (lowest) and best
 * discount (highest) among instruments issued after it. Returns the
 * instrument with those terms applied (method becomes POST_MONEY_SAFE).
 */
export function resolveMfnTerms(
  instrument: ConvertibleInstrument,
  peers: readonly ConvertibleInstrument[] = [],
): { instrument: ConvertibleInstrument; sourceIds: string[] } {
  if (instrument.method !== "MFN_SAFE") return { instrument, sourceIds: [] };
  let cap: Decimal | null = instrument.valuationCap ?? null;
  let discount: Decimal | null = instrument.discountRate ?? null;
  const sourceIds: string[] = [];
  for (const peer of peers) {
    if (peer.id === instrument.id) continue;
    if (peer.issueDate.getTime() <= instrument.issueDate.getTime()) continue;
    if (peer.method === "MFN_SAFE") continue;
    if (peer.valuationCap && (!cap || peer.valuationCap.lt(cap))) {
      cap = peer.valuationCap;
      sourceIds.push(peer.id);
    }
    if (peer.discountRate && (!discount || peer.discountRate.gt(discount))) {
      discount = peer.discountRate;
      if (!sourceIds.includes(peer.id)) sourceIds.push(peer.id);
    }
  }
  return {
    instrument: { ...instrument, method: "POST_MONEY_SAFE", valuationCap: cap, discountRate: discount },
    sourceIds,
  };
}

export interface ConversionPrice {
  price: Decimal;
  basis: ConversionResult["priceBasis"];
}

/** Holder-favorable (lowest) price among cap, discount and round price. */
export function conversionPrice(
  instrument: ConvertibleInstrument,
  roundPrice: Decimal,
  companyCapitalization: Decimal,
): ConversionPrice {
  let best: ConversionPrice = { price: roundPrice, basis: "ROUND_PRICE" };
  if (instrument.discountRate && instrument.discountRate.gt(0)) {
    const d = roundPrice.mul(ONE.minus(instrument.discountRate));
    if (d.lt(best.price)) best = { price: d, basis: "DISCOUNT" };
  }
  if (instrument.valuationCap && companyCapitalization.gt(0)) {
    const c = new Decimal(instrument.valuationCap.toString()).div(companyCapitalization);
    if (c.lte(best.price)) best = { price: c, basis: "CAP" };
  }
  return best;
}

/** Principal plus interest accrued up to the conversion date. */
export function conversionAmount(
  instrument: ConvertibleInstrument,
  conversionDate: Date,
): Decimal {
  const principal = toDecimal(instrument.principal);
  if (!instrument.interest) return principal;
  return principal.plus(
    accruedInterest(principal, instrument.interest, instrument.issueDate, conversionDate),
  );
}

/**
 * Convert one instrument at an equity financing. The holder gets the lower of
 * the cap price (valuationCap / companyCapitalization) and the discount price
 * (roundPrice × (1 − discount)), or the round price when neither applies.
 * Shares are rounded down.
 */
export function convertInstrument(
  rawInput: ConvertibleInstrument,
  context: ConversionContext,
): ConversionResult {
  const input = normalizeInstrument(rawInput);
  const { instrument, sourceIds } = resolveMfnTerms(
    input,
    context.peers?.map(normalizeInstrument),
  );
  const amount = conversionAmount(instrument, context.conversionDate);
  const roundPrice = new Decimal(context.roundPricePerShare.toString());
  if (roundPrice.lte(0)) throw new RangeError("roundPricePerShare must be positive");

  const { price, basis } = conversionPrice(
    instrument,
    roundPrice,
    bigintToDecimal(context.companyCapitalization),
  );

  const assumptions: string[] = [];
  if (input.method === "MFN_SAFE") {
    assumptions.push(
      sourceIds.length
        ? `MFN SAFE ${input.id} adopts terms from ${sourceIds.join(", ")}.`
        : `MFN SAFE ${input.id} has no later instrument with better terms; converts at the round price.`,
    );
  }
  if (instrument.interest && amount.gt(instrument.principal.toString())) {
    assumptions.push(
      `Interest on ${input.id} accrued ${instrument.interest.method.toLowerCase()} through ${context.conversionDate.toISOString().slice(0, 10)}.`,
    );
  }

  return {
    instrumentId: input.id,
    stakeholderId: input.stakeholderId,
    conversionAmount: amount,
    conversionPrice: price,
    priceBasis: basis,
    shares: floorToBigInt(amount.div(price)),
    assumptions,
  };
}

