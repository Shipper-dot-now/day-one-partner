import type { Database } from "@dop/db";
import type { Stripe } from "@dop/stripe";
import {
  existingReferral,
  findCredit,
  type SaleInput,
} from "./attribute-sale.ts";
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
  if (await existingReferral(db, sale)) return false;
  const credit = await findCredit(db, sale);
  return credit?.source === "signup";
}

/**
 * The most Stripe customers under one email whose payments are read: a
 * company's Checkout can make a new customer for each purchase.
 */
const MAX_CUSTOMERS = 25;

/** When the person behind a Stripe sale first paid, under any customer. */
export async function stripeFirstPayment(
  stripe: Stripe,
  sale: Pick<SaleInput, "stripeCustomerId" | "email">,
): Promise<FirstPayment> {
  const ids = new Set(sale.stripeCustomerId ? [sale.stripeCustomerId] : []);
  // Stripe matches the email's case exactly, and most are kept in lowercase.
  const { email } = sale;
  for (const spelling of new Set(email ? [email, email.toLowerCase()] : [])) {
    const { data } = await stripe.customers.list({
      email: spelling,
      limit: MAX_CUSTOMERS,
    });
    for (const customer of data) ids.add(customer.id);
  }
  let first: number | null = null;
  for (const customer of ids) {
    for await (const charge of stripe.charges.list({ customer, limit: 100 })) {
      if (charge.status !== "succeeded" || charge.amount <= 0) continue;
      first = Math.min(first ?? charge.created, charge.created);
    }
  }
  return { at: first === null ? null : new Date(first * 1000) };
}
