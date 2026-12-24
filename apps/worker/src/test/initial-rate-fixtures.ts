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
  invoices?: Record<string, string[]>;
  /** Each Stripe customer under the payer's email; only cus_1 otherwise. */
  customers?: string[];
  onRequest?: (path: string, query: URLSearchParams) => void;
}) {
  return fakeStripe(({ path, query }) => {
    input.onRequest?.(path, query);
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
