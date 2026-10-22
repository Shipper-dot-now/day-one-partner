import { type Money, money } from "./money.ts";

// Stripe's zero-decimal currencies: an amount is already in whole units.
// https://docs.stripe.com/currencies#zero-decimal
const ZERO_DECIMAL = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);
const THREE_DECIMAL = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

/** How many minor-unit digits the currency has (2 for USD, 0 for JPY). */
export function minorUnitDigits(currency: string): number {
  if (ZERO_DECIMAL.has(currency)) return 0;
  if (THREE_DECIMAL.has(currency)) return 3;
  return 2;
}

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/**
 * Parses an amount a person typed in major units ("25", "25.5") into money,
 * exactly: no floats. Rejects more decimals than the currency has.
 */
export function parseMoney(input: string, currency: string): Money {
  const match = DECIMAL.exec(input.trim());
  const digits = minorUnitDigits(currency);
  const [, whole = "", fraction = ""] = match ?? [];
  if (!match || fraction.length > digits) {
    throw new RangeError(
      `"${input}" isn't an amount in ${currency} (up to ${digits} decimals)`,
    );
  }
  return money(BigInt(whole + fraction.padEnd(digits, "0")), currency);
}

/**
 * The amount as a plain decimal string in major units ("25.00", "-9.80",
 * "500" for JPY), exact for any size, for display formatting.
 */
export function toDecimalString(m: Money): string {
  const digits = minorUnitDigits(m.currency);
  const sign = m.amount < 0n ? "-" : "";
  const units = (m.amount < 0n ? -m.amount : m.amount)
    .toString()
    .padStart(digits + 1, "0");
  if (digits === 0) return `${sign}${units}`;
  return `${sign}${units.slice(0, -digits)}.${units.slice(-digits)}`;
}

/**
 * The amount as text for emails and other plain-text places ("$1,234.50"),
 * formatted from the exact decimal string, never a float.
 */
export function formatMoney(m: Money, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency,
  }).format(toDecimalString(m) as `${number}`);
}

/** Several currencies in one phrase: "$120.00 and €40.00". */
export function formatAmounts(amounts: Money[], locale = "en-US"): string {
  const parts = amounts.map((m) => formatMoney(m, locale));
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(parts);
}
