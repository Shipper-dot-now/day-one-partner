import type { Schemas } from "@dop/api-client";
import { money, toDecimalString } from "@dop/core";

/**
 * Money from the API (an integer string of minor units) as a localized
 * amount, "$1,234.50". Formatted from an exact decimal string, never a float.
 */
export function formatMoney({ amount, currency }: Schemas["Money"]): string {
  const decimal = toDecimalString(money(BigInt(amount), currency));
  const format = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
  });
  // Intl formats a numeric string exactly, keeping every digit.
  return format.format(decimal as `${number}`);
}
