import { Decimal } from "@/lib/captable/decimal";
import { currencyMinorUnits } from "./format";

/** Strict decimal string: optional sign, digits, optional fractional part. */
export const DECIMAL_STRING_REGEX = /^-?\d+(\.\d+)?$/;

/** ISO-4217 alphabetic code (three upper-case letters). */
export const CURRENCY_REGEX = /^[A-Z]{3}$/;

// Intl-only helper, kept in format.ts so client components can use it
// without pulling in Decimal.
export { currencyMinorUnits };

/**
 * Strict parser for user/API input: accepts Decimal instances or plain
 * decimal strings only (no exponents, no JS numbers).
 */
export function parseDecimalInput(value: string | Decimal): Decimal {
  if (typeof value !== "string") return value;
  if (!DECIMAL_STRING_REGEX.test(value.trim())) {
    throw new Error(`Invalid decimal value: "${value}"`);
  }
  return new Decimal(value.trim());
}

/** Rounds a money amount to the currency's minor units (half-up). */
export function roundMoney(amount: Decimal, currency: string): Decimal {
  return amount.toDecimalPlaces(
    currencyMinorUnits(currency),
    Decimal.ROUND_HALF_UP,
  );
}

export type FxInput = {
  /** Amount as received, in `originalCurrency`. */
  originalAmount: string | Decimal;
  originalCurrency: string;
  /** Company functional currency (from CompanySettings). */
  functionalCurrency: string;
  /**
   * Units of functional currency per 1 unit of original currency on `fxDate`.
   * Required when currencies differ; ignored (forced to 1) when equal.
   */
  fxRate?: string | Decimal | null;
  fxDate?: Date | null;
};

export type FxResult = {
  originalAmount: Decimal;
  originalCurrency: string;
  amount: Decimal;
  currency: string;
  fxRate: Decimal;
  fxDate: Date | null;
};

export class FxError extends Error {
  constructor(
    public readonly code:
      | "INVALID_CURRENCY"
      | "FX_RATE_REQUIRED"
      | "FX_DATE_REQUIRED"
      | "NON_POSITIVE_FX_RATE"
      | "NON_POSITIVE_AMOUNT",
    message: string,
  ) {
    super(message);
    this.name = "FxError";
  }
}

/**
 * Converts an investment amount from its original currency into the
 * company's functional currency, keeping the original amount, the rate and
 * the rate date (practice F: money is Decimal + ISO-4217, foreign
 * contributions store original value and the FX of the date).
 */
export function convertToFunctional(input: FxInput): FxResult {
  const originalCurrency = input.originalCurrency.toUpperCase();
  const functionalCurrency = input.functionalCurrency.toUpperCase();

  for (const code of [originalCurrency, functionalCurrency]) {
    if (!CURRENCY_REGEX.test(code)) {
      throw new FxError("INVALID_CURRENCY", `Invalid currency code "${code}"`);
    }
  }

  const originalAmount = parseDecimalInput(input.originalAmount);
  if (originalAmount.lte(0)) {
    throw new FxError("NON_POSITIVE_AMOUNT", "Amount must be greater than 0");
  }

  if (originalCurrency === functionalCurrency) {
    return {
      originalAmount: roundMoney(originalAmount, originalCurrency),
      originalCurrency,
      amount: roundMoney(originalAmount, functionalCurrency),
      currency: functionalCurrency,
      fxRate: new Decimal(1),
      fxDate: input.fxDate ?? null,
    };
  }

  if (input.fxRate === undefined || input.fxRate === null) {
    throw new FxError(
      "FX_RATE_REQUIRED",
      `An FX rate ${originalCurrency}→${functionalCurrency} is required`,
    );
  }
  if (!input.fxDate) {
    throw new FxError(
      "FX_DATE_REQUIRED",
      "The FX rate date is required for foreign-currency investments",
    );
  }

  const fxRate = parseDecimalInput(input.fxRate);
  if (fxRate.lte(0)) {
    throw new FxError("NON_POSITIVE_FX_RATE", "FX rate must be positive");
  }

  return {
    originalAmount: roundMoney(originalAmount, originalCurrency),
    originalCurrency,
    amount: roundMoney(originalAmount.mul(fxRate), functionalCurrency),
    currency: functionalCurrency,
    fxRate,
    fxDate: input.fxDate,
  };
}
