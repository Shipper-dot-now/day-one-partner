import type { Database } from "@dop/db";
import type { Stripe } from "@dop/stripe";
import {
  type CaptureScope,
  captureTimes,
  collectedFunds,
  paymentTime,
} from "../commissions/capture-times.ts";
import {
  existingReferral,
  findCredit,
  type SaleInput,
} from "./attribute-sale.ts";
import { precedesCredit } from "./referral-order.ts";
import { type FirstPayment, signupFor } from "./signup-credit.ts";

/**
 * Whether only a sign-up credits this sale, so that when its customer first
 * paid decides it (see signupCredit). The sign-up is looked up first: most
 * customers have none.
 */
export async function creditedBySignup(
  db: Database,
  sale: SaleInput,
): Promise<boolean> {
  const { workspaceId, email } = sale;
  if (!email || !(await signupFor(db, { workspaceId, email }))) return false;
  const existing = await existingReferral(db, sale);
  if (existing && !(await precedesCredit(db, existing, sale))) return false;
  const credit = await findCredit(db, sale);
  return credit?.source === "signup";
}

/** When the person behind a Stripe sale first paid, under any customer. */
export async function stripeFirstPayment(
  stripe: Stripe,
  sale: Pick<SaleInput, "stripeCustomerId" | "email">,
  scope?: CaptureScope,
): Promise<FirstPayment> {
  const ids = await customerIds(stripe, sale);
  let first: Date | null = null;
  for (const customer of ids) {
    const expected = scope && {
      customerId: customer,
      livemode: scope.livemode,
    };
    const times = scope
      ? await captureTimes(scope, customer)
      : new Map<string, Date | null>();
    for await (const charge of stripe.charges.list({
      customer,
      limit: 100,
      expand: ["data.payment_intent"],
    })) {
      if (!collectedFunds(charge, expected)) continue;
      const at = await paymentTime({ times, stripe, charge });
      if (!first || at < first) first = at;
    }
  }
  return { at: first };
}

async function customerIds(
  stripe: Stripe,
  sale: Pick<SaleInput, "stripeCustomerId" | "email">,
) {
  const ids = new Set(sale.stripeCustomerId ? [sale.stripeCustomerId] : []);
  // Stripe matches the email's case exactly, and most are kept in lowercase.
  const { email } = sale;
  for (const spelling of new Set(email ? [email, email.toLowerCase()] : [])) {
    // Checkout can make a new customer per purchase. A page of card
    // checks must not hide an older customer who actually paid.
    for await (const customer of stripe.customers.list({
      email: spelling,
      limit: 100,
    }))
      ids.add(customer.id);
  }
  return ids;
}
