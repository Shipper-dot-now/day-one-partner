import {
  type Database,
  type PaymentProvider,
  type ProviderEvent,
  providerConnections,
} from "@dop/db";
import {
  connectionCredentials,
  ProviderAuthError,
  type ProviderClients,
} from "@dop/providers";
import type { TokenCipher } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { creditedBySignup } from "../attribution/first-payment.ts";
import type { FirstPayment } from "../attribution/signup-credit.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";
import { initialRateTarget } from "../commissions/initial-program.ts";
import { eventOwner } from "../stripe-events/owner.ts";
import { paddleReaders } from "./paddle.ts";
import { polarReaders } from "./polar.ts";
import {
  type ProviderReaders,
  type ProviderSale,
  saleInputOf,
} from "./sales.ts";

/** Every payment by a customer, as its provider's API returns them. */
export type ProviderPayments = (input: {
  connectionId: string;
  customerId: string;
}) => Promise<Record<string, unknown>[]>;

const READERS: Record<PaymentProvider, ProviderReaders> = {
  paddle: paddleReaders,
  polar: polarReaders,
};
const isPaymentProvider = (value: string): value is PaymentProvider =>
  value in READERS;

type History = {
  firstPayment: FirstPayment | undefined;
  initialPaymentHistory: InitialPaymentHistory | undefined;
};

/**
 * A Paddle or Polar customer's payment history, read from the provider when
 * a sale depends on it: one credited by a sign-up (only new customers
 * count), or one earning under an initial rate (which payment is this?).
 */
export async function resolveProviderHistory(input: {
  db: Database;
  event: ProviderEvent;
  customerEmail: string | null;
  providerPayments: ProviderPayments | undefined;
}): Promise<History> {
  const { db, event, providerPayments: load } = input;
  const none: History = {
    firstPayment: load ? "not_asked" : undefined,
    initialPaymentHistory: undefined,
  };
  if (!isPaymentProvider(event.provider) || !event.providerAccountId)
    return none;
  const readers = READERS[event.provider];
  if (!readers.paymentTypes.includes(event.type)) return none;
  const paid = readers.sale(event);
  if (!paid || !load) return none;
  const owner = await eventOwner(db, {
    eventId: event.id,
    provider: event.provider,
    accountId: event.providerAccountId,
    livemode: event.livemode,
    workspaceId: event.workspaceId,
  });
  if (owner?.status !== "active" || !owner.providerConnectionId) return none;
  const sale = saleInputOf(
    { ...paid, customerEmail: paid.customerEmail ?? input.customerEmail },
    { workspaceId: owner.workspaceId, event },
  );
  const bySignup = await creditedBySignup(db, sale);
  if (!bySignup && !(await initialRateTarget(db, sale))) return none;
  const { customerId } = paid;
  const connectionId = owner.providerConnectionId;
  const listing: Promise<Record<string, unknown>[]> = load({
    connectionId,
    customerId,
  });
  const sales = salesOf(readers, { customerId, listed: await listing });
  const first = sales.reduce<Date | null>(
    (at, { paidAt }) => (at && at <= paidAt ? at : paidAt),
    null,
  );
  return {
    firstPayment: bySignup ? { at: first } : "not_asked",
    initialPaymentHistory: {
      customerId,
      sales: sales.map(({ paymentId, paidAt }) => ({
        id: paymentId,
        paymentIntentId: null,
        createdAt: paidAt,
      })),
      invoiceSales: {},
    },
  };
}

/** The payments that took money, each read as its own event would be. */
function salesOf(
  readers: ProviderReaders,
  input: { customerId: string; listed: Record<string, unknown>[] },
): ProviderSale[] {
  const sales = new Map<string, ProviderSale>();
  for (const data of input.listed) {
    const sale = readers.sale({ payload: { data } });
    if (!sale || sale.paid <= 0n) continue;
    if (sale.customerId !== input.customerId)
      throw new Error("The payment history returned a different customer");
    sales.set(sale.paymentId, sale);
  }
  return [...sales.values()];
}

/** Far more payments than a customer makes; a list still going is wrong. */
const MAX_PAGES = 100;

/** Reads histories with each connection's own key. */
export function createProviderPayments(deps: {
  db: Database;
  cipher: TokenCipher;
  clients: ProviderClients;
}): ProviderPayments {
  return async ({ connectionId, customerId }) => {
    const [connection] = await deps.db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.id, connectionId));
    const credentials =
      connection && connectionCredentials(deps.cipher, connection);
    if (!credentials)
      throw new Error("No working key to read the customer's payment history");
    const list =
      connection.provider === "paddle"
        ? paddlePages(deps.clients.paddle(credentials.apiKey), customerId)
        : polarPages(
            deps.clients.polar(credentials.apiKey, connection.livemode),
            customerId,
          );
    try {
      return await allPages(list);
    } catch (error) {
      if (!(error instanceof ProviderAuthError)) throw error;
      throw new Error(
        connection.provider === "paddle"
          ? "Paddle's key can't read the customer's payment history: it needs transaction.read. Reconnect Paddle with a key that has it."
          : "Polar's token can't read the customer's payment history: it needs orders:read. Reconnect Polar with a token that has it.",
        { cause: error },
      );
    }
  };
}

type Page = { items: Record<string, unknown>[]; hasMore: boolean };

async function allPages(next: () => Promise<Page>) {
  const items: Record<string, unknown>[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { items: found, hasMore } = await next();
    items.push(...found);
    if (!hasMore) return items;
  }
  throw new Error("The customer's payment history didn't end");
}

function paddlePages(
  client: ReturnType<ProviderClients["paddle"]>,
  customerId: string,
) {
  let after: string | undefined;
  return async (): Promise<Page> => {
    const page = await client.customerTransactions({ customerId, after });
    after = page.transactions.at(-1)?.id;
    return {
      items: page.transactions,
      hasMore: page.hasMore && after !== undefined,
    };
  };
}

function polarPages(
  client: ReturnType<ProviderClients["polar"]>,
  customerId: string,
) {
  let page = 0;
  return (): Promise<Page> => {
    page += 1;
    return client.customerOrders({ customerId, page });
  };
}
