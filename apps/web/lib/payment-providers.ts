/** Where a company's customers pay: what a workspace connects, and where each sale came from. */
export const PROVIDER_LABELS = {
  stripe: "Stripe",
  paddle: "Paddle",
  polar: "Polar",
} as const;

export type SaleProvider = keyof typeof PROVIDER_LABELS;

export const SALE_PROVIDERS: readonly SaleProvider[] = [
  "stripe",
  "paddle",
  "polar",
];

/** The provider's name when exactly one is connected; otherwise a general one. */
export function providerName(
  connected: readonly SaleProvider[] | undefined,
): string {
  const [only, ...others] = connected ?? [];
  return only && others.length === 0
    ? PROVIDER_LABELS[only]
    : "your payment provider";
}
