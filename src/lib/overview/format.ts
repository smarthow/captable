/**
 * Locale-aware display formatting for exact decimal strings. Values are
 * rounded with Decimal and grouped through `Intl` on BigInt integer parts, so
 * no amount ever passes through a binary float.
 */
import { toDecimal } from "@/lib/captable";

const replaceFraction = (
  formatter: Intl.NumberFormat,
  value: string,
  digits: number,
): string => {
  const fixed = toDecimal(value).toFixed(digits);
  const negative = fixed.startsWith("-");
  const [intPart = "0", fraction = ""] = fixed.replace("-", "").split(".");
  const absParts = formatter.formatToParts(BigInt(intPart));
  // Grouped integer digits of |value|, e.g. "1,234,567".
  const grouped = absParts
    .filter((p) => p.type === "integer" || p.type === "group")
    .map((p) => p.value)
    .join("");
  // Use the locale's own layout for the sign (e.g. "-$1.00" vs "-1,00 €");
  // BigInt(-0) would lose the sign of small negatives such as -0.004.
  const template = negative ? formatter.formatToParts(-1n) : absParts;
  let emitted = false;
  return template
    .map((part) => {
      if (part.type === "integer" || part.type === "group") {
        if (emitted) return "";
        emitted = true;
        return grouped;
      }
      return part.type === "fraction" ? fraction : part.value;
    })
    .join("");
};

/** "1234567.5", "USD", "en-US" → "$1,234,567.50"; "BRL", "pt-BR" → "R$ 1.234.567,50". */
export const formatMoney = (
  amount: string,
  currency: string,
  locale: string,
): string => {
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return replaceFraction(formatter, amount, digits);
};

/** Integer share count string → grouped ("10000000" → "10,000,000"). */
export const formatShares = (shares: string, locale: string): string =>
  new Intl.NumberFormat(locale).format(BigInt(shares));

/** Percentage string with two decimals → localized ("12.50" → "12.50%"). */
export const formatPercent = (percent: string, locale: string): string => {
  const formatter = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${replaceFraction(formatter, percent, 2)}%`;
};

/** Fraction string ("0.25") → localized percentage ("25.00%"). */
export const formatFraction = (fraction: string, locale: string): string =>
  formatPercent(toDecimal(fraction).times(100).toFixed(2), locale);

/**
 * Donut chart rows. The chart library only accepts numbers, so the exact
 * two-decimal percentage is converted here, for drawing only; the list next
 * to the chart shows the exact `display` string.
 */
export const toDonutData = (
  slices: ReadonlyArray<{ key: string; label: string; percent: string }>,
  locale: string,
) =>
  slices.map((slice) => ({
    key: slice.key,
    label: slice.label,
    value: Number(slice.percent),
    display: formatPercent(slice.percent, locale),
  }));

/**
 * "Equity $1,000.00 · Convertibles $500.00", plus amounts raised in other
 * currencies, which are never added to the functional-currency total.
 */
export const formatRaisedBreakdown = (
  breakdown: {
    equity: { amount: string; currency: string };
    convertibles: { amount: string; currency: string };
    otherCurrencies: ReadonlyArray<{ amount: string; currency: string }>;
  },
  locale: string,
): string => {
  const parts = [
    `Equity ${formatMoney(
      breakdown.equity.amount,
      breakdown.equity.currency,
      locale,
    )}`,
    `Convertibles ${formatMoney(
      breakdown.convertibles.amount,
      breakdown.convertibles.currency,
      locale,
    )}`,
  ];
  if (breakdown.otherCurrencies.length > 0) {
    const others = breakdown.otherCurrencies
      .map((m) => formatMoney(m.amount, m.currency, locale))
      .join(", ");
    parts.push(`Not included (other currencies): ${others}`);
  }
  return parts.join(" · ");
};
