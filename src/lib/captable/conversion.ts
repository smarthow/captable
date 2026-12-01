import {
  type Decimal,
  ONE,
  ZERO,
  bigintToDecimal,
  floorToBigInt,
  toDecimal,
  toDecimalOrNull,
} from "./decimal";
import {
  type ConversionContext,
  type ConversionResult,
  type ConvertibleInstrument,
  conversionMethodFor,
} from "./types";

/** Re-wrap every decimal so foreign decimal.js copies (e.g. Prisma's) are safe to use. */
export function normalizeInstrument(
  c: ConvertibleInstrument,
): ConvertibleInstrument {
  return {
    ...c,
    principal: toDecimal(c.principal),
    valuationCap: toDecimalOrNull(c.valuationCap),
    discountRate: toDecimalOrNull(c.discountRate),
    accruedInterest: toDecimalOrNull(c.accruedInterest),
  };
}

/**
 * Resolve MFN terms: the holder may adopt the best cap (lowest) and best
 * discount (highest) among non-MFN instruments issued after it. The result
 * converts as a post-money SAFE.
 */
export function resolveMfnTerms(
  instrument: ConvertibleInstrument,
  peers: readonly ConvertibleInstrument[] = [],
): { instrument: ConvertibleInstrument; sourceIds: string[] } {
  if (conversionMethodFor(instrument.kind) !== "MFN_SAFE") {
    return { instrument, sourceIds: [] };
  }
  let cap: Decimal | null = instrument.valuationCap ?? null;
  let discount: Decimal | null = instrument.discountRate ?? null;
  const sourceIds: string[] = [];
  for (const peer of peers) {
    if (peer.id === instrument.id) continue;
    if (peer.issueDate.getTime() <= instrument.issueDate.getTime()) continue;
    if (conversionMethodFor(peer.kind) === "MFN_SAFE") continue;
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
    instrument: {
      ...instrument,
      kind: "SAFE_POST_MONEY",
      valuationCap: cap,
      discountRate: discount,
    },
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
  if (instrument.discountRate?.gt(0)) {
    const d = roundPrice.mul(ONE.minus(instrument.discountRate));
    if (d.lt(best.price)) best = { price: d, basis: "DISCOUNT" };
  }
  if (instrument.valuationCap && companyCapitalization.gt(0)) {
    const c = toDecimal(instrument.valuationCap).div(companyCapitalization);
    if (c.lte(best.price)) best = { price: c, basis: "CAP" };
  }
  return best;
}

/** Principal plus the caller-supplied accrued interest. */
export function conversionAmount(instrument: ConvertibleInstrument): Decimal {
  const interest = instrument.accruedInterest
    ? toDecimal(instrument.accruedInterest)
    : ZERO;
  if (interest.isNegative()) {
    throw new RangeError("accruedInterest cannot be negative");
  }
  return toDecimal(instrument.principal).plus(interest);
}

/**
 * Convert one instrument at an equity financing. The holder gets the lower of
 * the cap price (valuationCap / companyCapitalization) and the discount price
 * (roundPrice × (1 − discount)), or the round price when neither applies.
 * Principal + accruedInterest converts; shares are rounded down.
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
  const amount = conversionAmount(instrument);
  const roundPrice = toDecimal(context.roundPricePerShare);
  if (roundPrice.lte(0)) {
    throw new RangeError("roundPricePerShare must be positive");
  }

  const { price, basis } = conversionPrice(
    instrument,
    roundPrice,
    bigintToDecimal(context.companyCapitalization),
  );

  const assumptions: string[] = [];
  if (conversionMethodFor(input.kind) === "MFN_SAFE") {
    assumptions.push(
      sourceIds.length
        ? `MFN SAFE ${input.id} adopts terms from ${sourceIds.join(", ")}.`
        : `MFN SAFE ${input.id} has no later instrument with better terms; converts at the round price.`,
    );
  }
  if (instrument.accruedInterest?.gt(0)) {
    assumptions.push(
      `${input.id} converts principal plus ${instrument.accruedInterest.toFixed()} accrued interest as of ${context.conversionDate.toISOString().slice(0, 10)}.`,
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
