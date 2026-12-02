import { Decimal } from "@/lib/captable/decimal";
import {
  type FxResult,
  convertToFunctional,
  parseDecimalInput,
  roundMoney,
} from "./money";
import type { TRecordRound } from "./schema";

export type PlannedIssuance = {
  stakeholderId: string;
  money: FxResult;
  shares: bigint;
  /** Functional-currency value of `shares` at the round price. */
  sharesValue: Decimal;
  /** amount − sharesValue (cash not converted into whole shares). */
  residual: Decimal;
  sharesOverridden: boolean;
  comments?: string;
};

export type IssuancePlan = {
  currency: string;
  pricePerShare: Decimal;
  issuances: PlannedIssuance[];
  totalAmount: Decimal;
  totalShares: bigint;
};

/**
 * Builds the per-investor issuance plan for a priced round: converts each
 * investment to the functional currency and derives the whole number of
 * shares at the round price (floor — fractional shares are never issued).
 * Pure: no I/O, no pack rules; warnings are produced separately by the
 * jurisdiction pack.
 */
export function buildIssuancePlan(
  round: Pick<TRecordRound, "pricePerShare" | "investors">,
  functionalCurrency: string,
): IssuancePlan {
  const pricePerShare = parseDecimalInput(round.pricePerShare);
  if (pricePerShare.lte(0)) {
    throw new Error("Price per share must be greater than 0");
  }

  let totalAmount = new Decimal(0);
  let totalShares = 0n;

  const issuances = round.investors.map((inv): PlannedIssuance => {
    const money = convertToFunctional({
      originalAmount: inv.originalAmount,
      originalCurrency: inv.originalCurrency,
      functionalCurrency,
      fxRate: inv.fxRate,
      fxDate: inv.fxDate,
    });

    const shares =
      inv.shares !== undefined
        ? BigInt(inv.shares)
        : BigInt(
            money.amount
              .div(pricePerShare)
              .toDecimalPlaces(0, Decimal.ROUND_DOWN)
              .toFixed(0),
          );

    const sharesValue = roundMoney(
      pricePerShare.mul(shares.toString()),
      functionalCurrency,
    );

    totalAmount = totalAmount.add(money.amount);
    totalShares += shares;

    return {
      stakeholderId: inv.stakeholderId,
      money,
      shares,
      sharesValue,
      residual: money.amount.sub(sharesValue),
      sharesOverridden: inv.shares !== undefined,
      comments: inv.comments,
    };
  });

  return {
    currency: functionalCurrency.toUpperCase(),
    pricePerShare,
    issuances,
    totalAmount,
    totalShares,
  };
}
