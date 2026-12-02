/**
 * Display-only formatting for decimal/integer strings. Intl.NumberFormat
 * accepts numeric strings (ES2023), which preserves precision for large
 * share counts and amounts. No arithmetic happens here.
 */
/**
 * Number of minor-unit digits for an ISO-4217 currency (USD → 2, JPY → 0,
 * BHD → 3), from Intl so no table is maintained here. Falls back to 2 for
 * codes the runtime does not know.
 */
export function currencyMinorUnits(currency: string): number {
  try {
    const digits = new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits;
    return digits ?? 2;
  } catch {
    return 2;
  }
}

type IntlStringFormat = (value: string) => string;

function fmt(options: Intl.NumberFormatOptions, locale?: string) {
  const nf = new Intl.NumberFormat(locale, options);
  return nf.format as unknown as IntlStringFormat;
}

export function formatMoney(
  value: string | null | undefined,
  currency: string,
  locale?: string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  return fmt({ style: "currency", currency }, locale)(value);
}

/** Price per share keeps up to 6 decimals (e.g. 0.00001 par-like prices). */
export function formatPrice(
  value: string | null | undefined,
  currency: string,
  locale?: string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  return fmt(
    { style: "currency", currency, maximumFractionDigits: 6 },
    locale,
  )(value);
}

export function formatShares(
  value: string | null | undefined,
  locale?: string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  return fmt({ maximumFractionDigits: 0 }, locale)(value);
}

/** `value` is a fraction ("0.125" → "12.50%"). */
export function formatPct(
  value: string | null | undefined,
  locale?: string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  return fmt(
    { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 },
    locale,
  )(value);
}

export function formatDate(value: string | null | undefined, locale?: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value));
}

/**
 * Converts a user-typed percentage string into a fraction string by shifting
 * the decimal point two places ("12.5" → "0.125"), without float math.
 */
export function percentToFraction(percent: string): string {
  const trimmed = percent.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid percentage: "${percent}"`);
  }
  const [intPart = "0", fracPart = ""] = trimmed.split(".");
  const digits = `${intPart.padStart(3, "0")}${fracPart}`;
  const whole = digits.slice(0, -2 - fracPart.length) || "0";
  const frac = digits.slice(whole.length).replace(/0+$/, "");
  const normalizedWhole = whole.replace(/^0+(?=\d)/, "");
  return frac ? `${normalizedWhole}.${frac}` : normalizedWhole;
}
