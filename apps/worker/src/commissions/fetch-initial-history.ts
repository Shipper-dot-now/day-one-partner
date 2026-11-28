import type { Stripe } from "@dop/stripe";
import type {
  InitialPaymentHistory,
  SuccessfulSale,
} from "./initial-history.ts";

function idOf(
  value: string | { id: string } | null | undefined,
): string | null {
  return typeof value === "string" ? value : (value?.id ?? null);
}

/** All successful charges count, including refunded or plan-ineligible sales. */
export async function fetchInitialPaymentHistory(input: {
  stripe: Stripe;
  customerId: string | null;
  invoiceIds: string[];
  livemode: boolean;
}): Promise<InitialPaymentHistory> {
  const { stripe, customerId, invoiceIds, livemode } = input;
  if (!customerId) {
    throw new Error(
      "A verified customer is required for initial rate payment history",
    );
  }
  const sales: SuccessfulSale[] = [];
  const charges = stripe.charges.list({
    limit: 100,
    customer: customerId,
    expand: ["data.payment_intent"],
  });
  for await (const charge of charges) {
    if (
      !charge.paid ||
      !charge.captured ||
      charge.status !== "succeeded" ||
      charge.amount <= 0
    )
      continue;
    if (idOf(charge.customer) !== customerId || charge.livemode !== livemode) {
      throw new Error(
        "Successful payment history returned a different customer",
      );
    }
    if (!charge.payment_intent || typeof charge.payment_intent === "string") {
      throw new Error(
        "Initial rates require expanded successful payment details",
      );
    }
    // A card payment authorised first and captured after (as billing tools
    // such as Chargebee take some) counts like any other: the uncaptured
    // ones were skipped above, and a sale's place is by when it was made.
    // Other methods settle days later, so their order can't be trusted.
    if (charge.payment_method_details?.type !== "card") {
      throw new Error("Initial rates require card payment history");
    }
    sales.push({
      id: charge.id,
      paymentIntentId: idOf(charge.payment_intent),
      createdAt: new Date(charge.created * 1000),
    });
  }
  const unique = [...new Map(sales.map((sale) => [sale.id, sale])).values()];
  const invoiceSales: Record<string, string[]> = {};
  for (const invoiceId of invoiceIds) {
    invoiceSales[invoiceId] = await salesForInvoice(stripe, invoiceId, unique);
  }
  return { customerId, sales: unique, invoiceSales };
}

async function salesForInvoice(
  stripe: Stripe,
  invoiceId: string,
  sales: SuccessfulSale[],
): Promise<string[]> {
  const ids = new Set<string>();
  const payments = stripe.invoicePayments.list({
    invoice: invoiceId,
    status: "paid",
    limit: 100,
  });
  for await (const payment of payments) {
    const intent = idOf(payment.payment.payment_intent);
    const charge = idOf(payment.payment.charge);
    if (payment.payment.type === "payment_record") {
      throw new Error(
        "Initial rates cannot verify externally recorded invoice payments",
      );
    }
    for (const sale of sales) {
      if ((intent && sale.paymentIntentId === intent) || sale.id === charge)
        ids.add(sale.id);
    }
  }
  return [...ids];
}
