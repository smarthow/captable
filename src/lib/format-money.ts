/**
 * Formats a decimal string as money without going through a JS float:
 * Intl.NumberFormat formats numeric strings exactly.
 */
export function formatMoney(
  amount: string,
  currency: string,
  locale = "en-US",
): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).format(amount as unknown as number);
  } catch {
    return `${currency} ${amount}`;
  }
}

/** Formats a percentage stored as a decimal string, e.g. "8" → "8%". */
export function formatPercent(value: string | null, locale = "en-US") {
  if (value === null) return "—";
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(
    value as unknown as number,
  )}%`;
}
