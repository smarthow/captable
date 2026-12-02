/**
 * Display formatting only (no arithmetic). Inputs are the string encodings
 * used by the DTOs, so no precision is lost on the way to the screen.
 */

export function formatQuantity(value: string, locale = "en-US") {
  try {
    return BigInt(value).toLocaleString(locale);
  } catch {
    return value;
  }
}

export function formatMoney(
  value: string | null,
  currency: string,
  locale = "en-US",
) {
  if (value === null) return "—";
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 10,
  });
  // Intl accepts decimal strings and formats them without float rounding.
  return formatter.format(value as unknown as number);
}

export function formatLedgerDate(value: Date | null, locale = "en-US") {
  if (!value) return "—";
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  }).format(value);
}
