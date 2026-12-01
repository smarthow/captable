import type { DecimalLike } from "./types";

const DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d+))?$/;

/**
 * Minimal exact decimal for fixtures and tests of the report framework,
 * so the framework stays free of Prisma/decimal library imports. Supports
 * only `toFixed` (round half away from zero, like decimal.js ROUND_HALF_UP
 * default used by Prisma.Decimal). Application code should use Prisma.Decimal.
 */
export const fixedDecimal = (value: string): DecimalLike => {
  const match = DECIMAL_PATTERN.exec(value);
  if (!match) throw new Error(`Invalid decimal "${value}"`);
  const [, sign = "", int = "0", frac = ""] = match;

  return {
    toFixed(decimalPlaces?: number) {
      if (decimalPlaces === undefined) return value;
      let digits = int + frac.padEnd(decimalPlaces, "0");
      const keep = int.length + decimalPlaces;
      const roundUp = (digits[keep] ?? "0") >= "5";
      digits = digits.slice(0, keep);
      if (roundUp) {
        const chars = digits.split("");
        let i = chars.length - 1;
        while (i >= 0) {
          if (chars[i] === "9") {
            chars[i] = "0";
            i--;
          } else {
            chars[i] = String(Number(chars[i]) + 1);
            break;
          }
        }
        digits = (i < 0 ? "1" : "") + chars.join("");
      }
      const intLen = digits.length - decimalPlaces;
      const intPart = digits.slice(0, intLen).replace(/^0+(?=\d)/, "");
      const fracPart = digits.slice(intLen);
      const isZero = /^[0]*$/.test(intPart + fracPart);
      return `${sign && !isZero ? "-" : ""}${intPart}${
        decimalPlaces > 0 ? `.${fracPart}` : ""
      }`;
    },
  };
};
