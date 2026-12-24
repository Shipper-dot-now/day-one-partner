import { z } from "zod";
import type { Stripe } from "./client.ts";

/** Monthly recurring revenue in minor units, by currency. */
export type Mrr = Map<string, bigint>;

const Coupon = z.object({
  percent_off: z.number().nullish(),
  amount_off: z.number().int().nullish(),
  currency: z.string().nullish(),
});
type Coupon = z.infer<typeof Coupon>;
const EVERYTHING_OFF: Coupon = { percent_off: 100 };

const Discount = z.object({
  end: z.number().nullish(),
  source: z
    .object({ coupon: z.union([z.string(), Coupon]).nullish() })
    .nullish(),
});
const Discounts = z.array(z.union([z.string(), Discount])).nullish();

const Item = z.object({
  quantity: z.number().int().nullish(),
  discounts: Discounts,
  price: z.object({
    currency: z.string(),
    unit_amount: z.number().int().nullish(),
    recurring: z
      .object({
        interval: z.enum(["day", "week", "month", "year"]),
        interval_count: z.number().int().positive(),
        usage_type: z.string().nullish(),
      })
      .nullish(),
  }),
});
type Item = z.infer<typeof Item>;

const Subscription = z.object({
  created: z.number().int(),
  pause_collection: z.unknown().nullish(),
  discounts: Discounts,
  items: z.object({ data: z.array(Item) }),
});

type Every = NonNullable<Item["price"]["recurring"]>;

/** An amount billed `every` so often, per month, rounded down. */
function perMonth(amount: bigint, every: Every): bigint {
  const count = BigInt(every.interval_count);
  if (every.interval === "month") return amount / count;
  if (every.interval === "year") return amount / (12n * count);
  const perYear = every.interval === "week" ? 52n : 365n;
  return (amount * perYear) / (12n * count);
}

/** Stripe's percentages have at most a few decimals: 33.33 is exact here. */
const PRECISION = 10_000;

function lessPercent(amount: bigint, coupons: Coupon[]): bigint {
  return coupons.reduce((left, { percent_off }) => {
    if (!percent_off) return left;
    const kept = 100 * PRECISION - Math.round(percent_off * PRECISION);
    return (left * BigInt(kept)) / BigInt(100 * PRECISION);
  }, amount);
}

/** What the coupons take off each period, in the item's own currency. */
const amountOff = (coupons: Coupon[], currency: string): bigint =>
  coupons.reduce(
    (sum, coupon) =>
      coupon.currency === currency ? sum + BigInt(coupon.amount_off ?? 0) : sum,
    0n,
  );

const atLeastZero = (amount: bigint) => (amount > 0n ? amount : 0n);

/** The discount's coupon, or its id; null once the discount has ended. */
function runningCoupon(
  discount: string | z.infer<typeof Discount>,
  now: Date,
): string | Coupon | null {
  // Not expanded, so what it takes off is unknown.
  if (typeof discount === "string") return EVERYTHING_OFF;
  if (discount.end && discount.end * 1000 <= now.getTime()) return null;
  return discount.source?.coupon ?? null;
}

/**
 * Reads the coupons behind discounts, each once. One that can't be read
 * (Stripe deleted it) counts as everything off, so MRR is never overstated.
 */
function couponReader(stripe: Stripe) {
  const read = new Map<string, Coupon>();
  const byId = async (id: string): Promise<Coupon> => {
    const seen = read.get(id);
    if (seen) return seen;
    const coupon = await stripe.coupons.retrieve(id).then(
      (found) => Coupon.parse(found),
      () => EVERYTHING_OFF,
    );
    read.set(id, coupon);
    return coupon;
  };
  return async (
    discounts: z.infer<typeof Discounts>,
    now: Date,
  ): Promise<Coupon[]> => {
    const coupons: Coupon[] = [];
    for (const discount of discounts ?? []) {
      const coupon = runningCoupon(discount, now);
      if (!coupon) continue;
      coupons.push(typeof coupon === "string" ? await byId(coupon) : coupon);
    }
    return coupons;
  };
}

/** One subscription's monthly amount: its items, less their discounts. */
async function monthlyAmount(
  subscription: z.infer<typeof Subscription>,
  couponsOf: ReturnType<typeof couponReader>,
  now: Date,
): Promise<{ currency: string; amount: bigint } | null> {
  const overall = await couponsOf(subscription.discounts, now);
  let total = 0n;
  let first: { currency: string; every: Every } | null = null;
  for (const { price, quantity, discounts } of subscription.items.data) {
    const every = price.recurring;
    // Metered and tiered prices have no fixed amount to count.
    if (!every || every.usage_type === "metered" || !price.unit_amount)
      continue;
    first ??= { currency: price.currency, every };
    const own = await couponsOf(discounts, now);
    const listed = BigInt(price.unit_amount) * BigInt(quantity ?? 1);
    const left = atLeastZero(
      lessPercent(listed, own) - amountOff(own, price.currency),
    );
    total += perMonth(lessPercent(left, overall), every);
  }
  if (!first) return null;
  const { currency, every } = first;
  const off = perMonth(amountOff(overall, currency), every);
  return {
    currency: currency.toUpperCase(),
    amount: atLeastZero(total - off),
  };
}

/**
 * A company's MRR from its active subscriptions in Stripe: each one's fixed
 * prices per month, less running discounts. Trials, paused and unpaid
 * subscriptions and metered or tiered prices don't count, and everything
 * rounds down, so it's never overstated. `closing` leaves out
 * subscriptions started from `closedAt` on: read just after a month ends,
 * it's how that month closed.
 */
export async function readMrr(
  stripe: Stripe,
  input: { closedAt: Date; now: Date },
): Promise<{ current: Mrr; closing: Mrr }> {
  const current: Mrr = new Map();
  const closing: Mrr = new Map();
  const couponsOf = couponReader(stripe);
  const add = (mrr: Mrr, currency: string, amount: bigint) =>
    mrr.set(currency, (mrr.get(currency) ?? 0n) + amount);
  for await (const row of stripe.subscriptions.list({
    status: "active",
    limit: 100,
    // Four levels are the most Stripe expands, so items' coupons are ids.
    expand: ["data.discounts.source.coupon", "data.items.data.discounts"],
  })) {
    const subscription = Subscription.parse(row);
    if (subscription.pause_collection) continue;
    const monthly = await monthlyAmount(subscription, couponsOf, input.now);
    if (!monthly) continue;
    add(current, monthly.currency, monthly.amount);
    if (subscription.created * 1000 < input.closedAt.getTime()) {
      add(closing, monthly.currency, monthly.amount);
    }
  }
  return { current, closing };
}
