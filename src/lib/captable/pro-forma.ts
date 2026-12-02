import {
  conversionAmount,
  conversionPrice,
  convertInstrument,
  normalizeInstrument,
  resolveMfnTerms,
} from "./conversion";
import { Decimal, ONE, ZERO, bigintToDecimal, toDecimal } from "./decimal";
import { POOL_KEY, ownershipFractions } from "./ownership";
import type {
  ConversionMethod,
  ConvertibleInstrument,
  PostRoundTableRow,
  ProFormaRoundInput,
  ProFormaRoundResult,
} from "./types";

/** Passes to settle each instrument's price basis (each pass is exact). */
const MAX_PASSES = 32;

/**
 * Which capitalization each instrument's cap price is measured against.
 *  - Post-money SAFE (and MFN, which is post-money): existing shares and grants
 *    + current pool + all converting securities; excludes the new pool increase
 *    (YC Post-Money Safe, "Company Capitalization").
 *  - Pre-money SAFE / convertible note: existing shares and grants + pool
 *    including the increase; excludes converting securities.
 */
function capitalizationFor(
  method: ConversionMethod,
  base: Decimal,
  conversions: Decimal,
  poolIncrease: Decimal,
): Decimal {
  return method === "POST_MONEY_SAFE" || method === "MFN_SAFE"
    ? base.plus(conversions)
    : base.plus(poolIncrease);
}

function defaultPriceScale(price: Decimal): number {
  // At least 4 decimal places and at least 4 significant digits.
  if (price.gte(1)) return 4;
  const magnitude = Math.floor(Math.log10(price.toNumber()));
  return Math.max(4, 3 - magnitude);
}

/**
 * Model a priced round with the option-pool shuffle and conversion of all
 * outstanding convertibles. The headline pre-money valuation is divided by the
 * pre-money fully-diluted capitalization, which includes converting securities
 * and the pool increase ("pre-money includes everything"):
 *
 *   S_pre = E + P0 + ΔP + ΣC,   price = V / S_pre,   N_i = A_i / price
 *   P0 + ΔP = t · S_post,       S_post = S_pre + ΣN = S_pre · (V + M) / V
 *
 * ΣC depends on the price (discounts) and on the capitalization (caps); it is
 * solved exactly (see below), then rounded: price down to `priceScale`
 * places, pool increase up, all share counts down.
 */
export function modelPricedRound(
  input: ProFormaRoundInput,
): ProFormaRoundResult {
  const V = toDecimal(input.preMoneyValuation);
  if (V.lte(0)) throw new RangeError("preMoneyValuation must be positive");
  const investments = input.investments.map((i) => ({
    stakeholderId: i.stakeholderId,
    amount: toDecimal(i.amount),
  }));
  if (investments.some((i) => i.amount.isNegative())) {
    throw new RangeError("investment amounts must be non-negative");
  }
  const M = investments.reduce((s, i) => s.plus(i.amount), ZERO);
  const E = bigintToDecimal(input.existingSharesAndGrants);
  const P0 = bigintToDecimal(input.existingAvailablePool);
  const base = E.plus(P0);
  const t = input.targetPoolPct ? toDecimal(input.targetPoolPct) : null;
  if (t && (t.isNegative() || t.gte(1))) {
    throw new RangeError("targetPoolPct must be in [0, 1)");
  }
  const shuffleDenominator = t ? ONE.minus(t.mul(V.plus(M)).div(V)) : ONE;
  if (shuffleDenominator.lte(0)) {
    throw new RangeError("targetPoolPct is too large for this round");
  }

  const normalized = input.convertibles.map(normalizeInstrument);
  const instruments: ConvertibleInstrument[] = normalized.map(
    (c) => resolveMfnTerms(c, normalized).instrument,
  );
  const amounts = instruments.map((c) => conversionAmount(c));

  const solve = (sumC: Decimal) => {
    let preShares = base.plus(sumC);
    let poolIncrease = ZERO;
    if (t) {
      const target = E.plus(sumC).div(shuffleDenominator);
      if (target.minus(E).minus(sumC).gt(P0)) {
        preShares = target;
        poolIncrease = target.minus(E).minus(sumC).minus(P0);
      }
    }
    return { preShares, poolIncrease, price: V.div(preShares) };
  };

  // For a fixed choice of price basis per instrument (cap / discount / round)
  // and of whether the pool shuffle is active, pre-money shares, the pool
  // increase and every conversion are affine in ΣC:
  //   S_pre = sA + sB·ΣC,  ΔP = pA + pB·ΣC,  C_i = a_i + b_i·ΣC
  // so ΣC = a + b·ΣC has the closed form ΣC = a / (1 − b). The bases are then
  // re-evaluated at the solution; a handful of passes settles them.
  const D = shuffleDenominator;
  const shuffleActive = (sumC: Decimal) =>
    t !== null && E.plus(sumC).div(D).minus(E).minus(sumC).gt(P0);
  const basesAt = (sumC: Decimal, st: ReturnType<typeof solve>) =>
    instruments.map(
      (c) =>
        conversionPrice(
          c,
          st.price,
          capitalizationFor(c.method, base, sumC, st.poolIncrease),
        ).basis,
    );

  let sumC = ZERO;
  let state = solve(sumC);
  let solved = instruments.length === 0;
  for (let pass = 0; pass < MAX_PASSES && !solved; pass++) {
    const shuffle = shuffleActive(sumC);
    const sA = shuffle ? E.div(D) : base;
    const sB = shuffle ? ONE.div(D) : ONE;
    const pA = shuffle ? E.div(D).minus(E).minus(P0) : ZERO;
    const pB = shuffle ? ONE.div(D).minus(ONE) : ZERO;
    const bases = basesAt(sumC, state);

    let a = ZERO;
    let b = ZERO;
    instruments.forEach((c, idx) => {
      const amount = amounts[idx] as Decimal;
      const basis = bases[idx];
      if (basis === "CAP" && c.valuationCap) {
        const k = amount.div(c.valuationCap);
        if (c.method === "POST_MONEY_SAFE" || c.method === "MFN_SAFE") {
          // C = A / (cap / (base + ΣC))
          a = a.plus(k.mul(base));
          b = b.plus(k);
        } else {
          // C = A / (cap / (base + ΔP))
          a = a.plus(k.mul(base.plus(pA)));
          b = b.plus(k.mul(pB));
        }
      } else {
        // C = A / ((V / S_pre) · (1 − d))
        const d =
          basis === "DISCOUNT" && c.discountRate ? c.discountRate : ZERO;
        const k = amount.div(V.mul(ONE.minus(d)));
        a = a.plus(k.mul(sA));
        b = b.plus(k.mul(sB));
      }
    });

    if (b.gte(ONE)) {
      throw new RangeError(
        "Convertibles would convert into 100% or more of the company's capitalization; check their caps and discounts",
      );
    }
    const next = a.div(ONE.minus(b));
    const nextState = solve(next);
    const nextBases = basesAt(next, nextState);
    solved =
      shuffleActive(next) === shuffle &&
      nextBases.every((basis, i) => basis === bases[i]);
    sumC = next;
    state = nextState;
  }
  if (!solved) {
    throw new Error(
      "pro-forma solver could not settle conversion price bases; check convertible terms",
    );
  }

  const scale = input.priceScale ?? defaultPriceScale(state.price);
  const pricePerShare = state.price.toDecimalPlaces(scale, Decimal.ROUND_DOWN);
  if (pricePerShare.lte(0)) {
    throw new RangeError("price per share rounds to zero; increase priceScale");
  }
  const poolIncrease = BigInt(
    state.poolIncrease.toDecimalPlaces(0, Decimal.ROUND_CEIL).toFixed(0),
  );

  const conversions = normalized.map((c, idx) => {
    const resolved = instruments[idx] as ConvertibleInstrument;
    const cap = capitalizationFor(
      resolved.method,
      base,
      sumC,
      state.poolIncrease,
    );
    return convertInstrument(c, {
      conversionDate: input.roundDate,
      roundPricePerShare: pricePerShare,
      companyCapitalization: BigInt(
        cap.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0),
      ),
      peers: normalized,
    });
  });
  const conversionShares = conversions.reduce((s, c) => s + c.shares, 0n);

  const newInvestorShares = investments.map((i) => ({
    stakeholderId: i.stakeholderId,
    amount: i.amount,
    shares: BigInt(
      i.amount
        .div(pricePerShare)
        .toDecimalPlaces(0, Decimal.ROUND_FLOOR)
        .toFixed(0),
    ),
  }));
  const newShares = newInvestorShares.reduce((s, i) => s + i.shares, 0n);

  const preMoneyFullyDilutedShares =
    input.existingSharesAndGrants +
    input.existingAvailablePool +
    poolIncrease +
    conversionShares;
  const postMoneyFullyDilutedShares = preMoneyFullyDilutedShares + newShares;
  if (postMoneyFullyDilutedShares > 0n) {
    const post = bigintToDecimal(postMoneyFullyDilutedShares);
    for (const c of conversions) {
      c.postMoneyOwnership = bigintToDecimal(c.shares)
        .div(post)
        .toDecimalPlaces(10);
    }
  }

  const assumptions = [
    `Price = pre-money ${V.toFixed()} ${
      input.currency
    } / ${preMoneyFullyDilutedShares} pre-money fully-diluted shares (includes converting securities and pool increase), rounded down to ${scale} decimals.`,
  ];
  if (t) {
    assumptions.push(
      poolIncrease > 0n
        ? `Pool increased by ${poolIncrease} shares pre-money to reach ${t
            .mul(100)
            .toFixed()}% of post-money (option pool shuffle).`
        : `Existing pool already meets the ${t
            .mul(100)
            .toFixed()}% target; no increase.`,
    );
  }
  for (const c of conversions) {
    for (const a of c.assumptions)
      if (!assumptions.includes(a)) assumptions.push(a);
  }

  let postRoundTable: PostRoundTableRow[] | undefined;
  if (input.existingHoldings) {
    const holdings = new Map<string, bigint>();
    const add = (id: string, q: bigint) =>
      holdings.set(id, (holdings.get(id) ?? 0n) + q);
    let existing = 0n;
    for (const h of input.existingHoldings) {
      add(h.stakeholderId, h.shares);
      existing += h.shares;
    }
    if (existing !== input.existingSharesAndGrants) {
      throw new RangeError(
        "existingHoldings must sum to existingSharesAndGrants",
      );
    }
    for (const c of conversions) add(c.stakeholderId, c.shares);
    for (const i of newInvestorShares) add(i.stakeholderId, i.shares);
    add(POOL_KEY, input.existingAvailablePool + poolIncrease);
    const fractions = ownershipFractions(holdings);
    postRoundTable = [...holdings].map(([holderId, shares]) => ({
      holderId,
      shares,
      ownership: fractions.get(holderId) as Decimal,
    }));
  }

  return {
    pricePerShare,
    preMoneyFullyDilutedShares,
    poolIncrease,
    postMoneyAvailablePool: input.existingAvailablePool + poolIncrease,
    conversions,
    newInvestorShares,
    postMoneyFullyDilutedShares,
    postMoneyValuation: pricePerShare.mul(
      postMoneyFullyDilutedShares.toString(),
    ),
    ...(postRoundTable ? { postRoundTable } : {}),
    assumptions,
  };
}
