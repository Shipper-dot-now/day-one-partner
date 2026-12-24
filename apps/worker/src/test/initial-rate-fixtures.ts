import {
  commissions,
  type Database,
  ledgerEntries,
  lockWorkspaceMoney,
} from "@dop/db";
import { fakeStripe, stripeList } from "@dop/stripe/testing";

export function sale(
  id: string,
  created: number,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    object: "charge",
    customer: "cus_1",
    livemode: false,
    currency: "usd",
    amount: 5_880,
    amount_captured: 5_880,
    paid: true,
    captured: true,
    status: "succeeded",
    created,
    payment_intent: { id: `pi_${id}`, capture_method: "automatic" },
    payment_method_details: { type: "card" },
    ...overrides,
  };
}

export function historyStripe(input: {
  charges: ReturnType<typeof sale>[];
  captures?: unknown[];
  invoices?: Record<string, string[]>;
  /** Each Stripe customer under the payer's email; only cus_1 otherwise. */
  customers?: string[];
  onRequest?: (path: string, query: URLSearchParams) => void;
}) {
  return fakeStripe(({ path, query }) => {
    input.onRequest?.(path, query);
    if (path === "/v1/events" && input.captures)
      return { status: 200, body: stripeList(input.captures) };
    if (path === "/v1/charges") {
      const customer = query.get("customer");
      const charges = input.customers
        ? input.charges.filter((row) => row.customer === customer)
        : input.charges;
      return { status: 200, body: stripeList(charges) };
    }
    if (path === "/v1/customers") {
      const ids = input.customers ?? ["cus_1"];
      return {
        status: 200,
        body: stripeList(ids.map((id) => ({ id, object: "customer" }))),
      };
    }
    if (path === "/v1/invoice_payments") {
      const ids = input.invoices?.[query.get("invoice") ?? ""] ?? [];
      return {
        status: 200,
        body: stripeList(
          ids.map((charge) => ({
            id: `ip_${charge}`,
            status: "paid",
            payment: { type: "payment_intent", payment_intent: `pi_${charge}` },
          })),
        ),
      };
    }
    throw new Error(`Unexpected Stripe request ${path}`);
  })("rk_test_initial_rates");
}

/** Seed an already settled duplicate from before history checks. Current
 * processing refuses to create the second award from a partial list. */
export async function seedDuplicateIntro(
  db: Database,
  payment: {
    id: string;
    invoice?: string;
    intent?: string;
    paidAt: number;
    paid: bigint;
    base: bigint;
    amount: bigint;
  },
) {
  const [original] = await db.select().from(commissions);
  if (!original?.rule || typeof original.rule !== "object")
    throw new Error("Missing first award");
  const rule = original.rule;
  await db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, original.workspaceId);
    const paidAt = new Date(payment.paidAt * 1000);
    const id = crypto.randomUUID();
    await tx.insert(commissions).values({
      ...original,
      id,
      providerEventId: null,
      stripeInvoiceId: payment.invoice ?? null,
      stripePaymentIntentId: payment.intent ?? null,
      paidAt,
      dueAt: new Date(
        paidAt.getTime() + original.dueAt.getTime() - original.paidAt.getTime(),
      ),
      paidAmount: payment.paid,
      baseAmount: payment.base,
      amount: payment.amount,
      rule: { ...rule, saleId: payment.id },
    });
    await tx.insert(ledgerEntries).values({
      workspaceId: original.workspaceId,
      affiliateId: original.affiliateId,
      commissionId: id,
      livemode: original.livemode,
      kind: "earned",
      amount: payment.amount,
      currency: original.currency,
      idempotencyKey: `earned:${id}`,
    });
  });
}
