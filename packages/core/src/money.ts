/**
 * Money is always an integer count of the currency's minor unit (cents for
 * USD), held as a bigint so no amount can lose precision. Floats never touch
 * money anywhere in the system.
 */
export type Money = {
  readonly amount: bigint;
  readonly currency: string;
};

const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const BASIS_POINTS_PER_WHOLE = 10_000n;

export function money(amount: bigint, currency: string): Money {
  if (!CURRENCY_PATTERN.test(currency)) {
    throw new TypeError(
      `Currency must be an uppercase ISO 4217 code, got "${currency}"`,
    );
  }
  return { amount, currency };
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount + b.amount, currency: a.currency };
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount - b.amount, currency: a.currency };
}

export function negate(m: Money): Money {
  return { amount: -m.amount, currency: m.currency };
}

/**
 * Applies a rate given in basis points (2_500 = 25%). Rounds half away from
 * zero, which keeps the result symmetric: the commission reversed by a refund
 * is exactly the negation of the commission earned on the payment.
 */
export function applyRate(m: Money, basisPoints: number): Money {
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) {
    throw new RangeError(
      `Rate must be a non-negative integer of basis points, got ${basisPoints}`,
    );
  }
  return {
    amount: divideRoundingHalfAwayFromZero(
      m.amount * BigInt(basisPoints),
      BASIS_POINTS_PER_WHOLE,
    ),
    currency: m.currency,
  };
}

/**
 * `m × numerator ÷ denominator`, rounded half away from zero: an exact share
 * of an amount, e.g. the tax-free part of a payment.
 */
export function share(m: Money, numerator: bigint, denominator: bigint): Money {
  if (denominator === 0n) throw new RangeError("Share of zero");
  return {
    amount: divideRoundingHalfAwayFromZero(m.amount * numerator, denominator),
    currency: m.currency,
  };
}

function divideRoundingHalfAwayFromZero(
  dividend: bigint,
  divisor: bigint,
): bigint {
  const quotient = dividend / divisor;
  const remainder = dividend % divisor;
  if (remainder * 2n >= divisor) return quotient + 1n;
  if (-remainder * 2n >= divisor) return quotient - 1n;
  return quotient;
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new TypeError(
      `Cannot combine ${a.currency} with ${b.currency} without conversion`,
    );
  }
}
