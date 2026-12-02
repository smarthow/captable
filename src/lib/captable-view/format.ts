/**
 * Locale-aware display formatting for the cap table view model.
 *
 * These helpers never do arithmetic: they hand the engine's decimal strings
 * straight to `Intl.NumberFormat`, which formats string decimals exactly
 * (no conversion through floating point, no precision loss on BigInt-sized
 * share counts).
 */
import type {
  ConvertibleAssumptionValue,
  FractionString,
  Money,
  ShareCount,
} from "./types";

// `Intl.NumberFormat#format` accepts decimal strings at runtime (ES2023);
// the ES2022 lib typings in this project only declare number | bigint.
type DecimalFormat = (value: string) => string;

const formatterCache = new Map<string, Intl.NumberFormat>();

const getFormatter = (
  locale: string,
  options: Intl.NumberFormatOptions,
): DecimalFormat => {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatterCache.get(key);

  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options);
    formatterCache.set(key, formatter);
  }

  return formatter.format as unknown as DecimalFormat;
};

export const EMPTY_CELL = "—";

const isZero = (value: string) => /^-?0*(\.0*)?$/.test(value);

export const formatShares = (
  value: ShareCount,
  locale: string,
  { blankZero = false }: { blankZero?: boolean } = {},
) => {
  if (blankZero && isZero(value)) {
    return EMPTY_CELL;
  }

  return getFormatter(locale, { maximumFractionDigits: 0 })(value);
};

export const formatMoney = (money: Money, locale: string) =>
  getFormatter(locale, { style: "currency", currency: money.currency })(
    money.amount,
  );

/** Formats an engine fraction as a percentage ("0.125" → "12.50%"). */
export const formatPercent = (value: FractionString, locale: string) =>
  getFormatter(locale, {
    style: "percent",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })(value);

export const formatIsoDate = (value: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));

export const formatAssumptionValue = (
  assumption: ConvertibleAssumptionValue,
  locale: string,
) => {
  switch (assumption.type) {
    case "money":
      return formatMoney(assumption.value, locale);
    case "percent":
      return formatPercent(assumption.value, locale);
    case "shares":
      return formatShares(assumption.value, locale);
    case "date":
      return formatIsoDate(assumption.value, locale);
    case "text":
      return assumption.value;
  }
};

const RELATIONSHIP_LABELS: Record<string, string> = {
  ADVISOR: "Advisor",
  BOARD_MEMBER: "Board member",
  CONSULTANT: "Consultant",
  EMPLOYEE: "Employee",
  EX_ADVISOR: "Ex advisor",
  EX_CONSULTANT: "Ex consultant",
  EX_EMPLOYEE: "Ex employee",
  EXECUTIVE: "Executive",
  FOUNDER: "Founder",
  INVESTOR: "Investor",
  NON_US_EMPLOYEE: "Non-US employee",
  OFFICER: "Officer",
};

export const relationshipLabel = (relationship: string) =>
  RELATIONSHIP_LABELS[relationship] ?? "Other";

/**
 * Per-currency amounts as Money, functional currency first and the others
 * alphabetically (for `*ByCurrency` records from the view model).
 */
export const moneyByCurrency = (
  amounts: Record<string, string>,
  functionalCurrency: string,
): Money[] =>
  Object.entries(amounts)
    .sort(([a], [b]) =>
      a === functionalCurrency
        ? -1
        : b === functionalCurrency
          ? 1
          : a.localeCompare(b),
    )
    .map(([currency, amount]) => ({ amount, currency }));
