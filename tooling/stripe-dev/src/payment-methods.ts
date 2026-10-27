/**
 * The methods that can be charged again at any moment, and are paid or
 * declined at once: everything our monthly fee relies on. Bank debits take
 * days and can be reversed for weeks; the rest can't be charged later.
 */
export const KEPT_METHODS = new Set([
  "card",
  "apple_pay",
  "google_pay",
  "link",
]);

type Preference = { display_preference?: { preference?: string | null } };

const isMethod = (value: unknown): value is Preference =>
  typeof value === "object" && value !== null && "display_preference" in value;

/** The methods a payment method configuration offers that we don't keep. */
export function methodsToTurnOff(configuration: object): string[] {
  return Object.entries(configuration)
    .filter(
      ([name, value]) =>
        !KEPT_METHODS.has(name) &&
        isMethod(value) &&
        value.display_preference?.preference === "on",
    )
    .map(([name]) => name)
    .sort();
}
