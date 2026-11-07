/** `T` with every key whose value may be undefined made optional instead. */
type Defined<T> = {
  [K in keyof T as undefined extends T[K] ? never : K]: T[K];
} & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<
    T[K],
    undefined
  >;
};

/**
 * A tool's parsed input without the fields the agent left out, so an
 * optional field is absent from the API request rather than `undefined`.
 */
export function defined<T extends Record<string, unknown>>(
  value: T,
): Defined<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as Defined<T>;
}

/** How each money tool describes amounts. */
export const moneyNote =
  "Money is an integer count of minor units as a string with an ISO currency code: {amount: '1500', currency: 'USD'} is $15.00, never a decimal.";

/** How each rule tool describes rates. */
export const rateNote =
  "Percentages are basis points: 2000 = 20%, 10000 = 100%.";
