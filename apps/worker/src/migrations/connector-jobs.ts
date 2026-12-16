import type { Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import { MigrationConflict } from "@dop/migrations/background";
import {
  type CustomerByEmail,
  type PromotionCodeLookup,
  processConnector,
  type StripeCustomerPage,
  tellAffiliatesStep,
} from "@dop/migrations/connectors";
import { type JobQueue, type JobRegistry, jobs } from "@dop/queue";
import {
  billingReferenceOf,
  type Stripe,
  stripeErrorKind,
  type TokenCipher,
} from "@dop/stripe";
import { connectorJobError } from "./connector-errors.ts";

type Dependencies = {
  db: Database;
  boss: JobQueue;
  logger: Logger;
  cipher: TokenCipher;
  webUrl: string;
  stripeFor: (connectionId: string) => Promise<Stripe>;
  fetch?: typeof fetch;
};
export function registerConnectorJobs(runner: JobRegistry, deps: Dependencies) {
  runner.work(
    jobs.migrationConnector.name,
    { localConcurrency: 2, pollingIntervalSeconds: 1 },
    async (batch) => {
      for (const job of batch) {
        const input = jobs.migrationConnector.payload.parse(job.data);
        const started = Date.now();
        try {
          const phase = await processConnector(
            {
              ...deps,
              decrypt: deps.cipher.decrypt,
              verifyStripeCustomer: (connectionId, customerId) =>
                verifyCustomer(deps, connectionId, customerId),
              findStripeCustomerByEmail: (connectionId, email) =>
                findCustomerByEmail(deps, connectionId, email),
              listStripeCustomers: (connectionId, after) =>
                listCustomers(deps, connectionId, after),
              findStripePromotionCode: (connectionId, code) =>
                findPromotionCode(deps, connectionId, code),
            },
            input,
            job.signal,
          );
          // Where an import's time goes: queue wait versus work, per phase.
          if (phase)
            deps.logger.info(
              {
                connectorId: input.connectorId,
                step: input.step,
                phase,
                waitedMs: Math.max(0, started - job.dueAt.getTime()),
                durationMs: Date.now() - started,
              },
              "connector step finished",
            );
        } catch (error) {
          await connectorJobError(deps, { ...job, data: input }, error);
        }
      }
    },
  );
  // "Tell your affiliates": a page of emails at a time (tell-affiliates.ts).
  // A failed page is retried whole: its emails and the next page were
  // queued in one transaction, so nobody is emailed twice.
  runner.work(jobs.migrationTellAffiliates.name, {}, async (batch) => {
    for (const job of batch)
      await tellAffiliatesStep(
        deps,
        jobs.migrationTellAffiliates.payload.parse(job.data),
      );
  });
}
/** The active promotion code customers type as `code`, if Stripe has one. */
async function findPromotionCode(
  deps: Dependencies,
  connectionId: string,
  code: string,
): Promise<PromotionCodeLookup> {
  const stripe = await deps.stripeFor(connectionId);
  try {
    const { data } = await stripe.promotionCodes.list({
      code,
      active: true,
      limit: 1,
    });
    const [found] = data;
    return found
      ? {
          status: "found",
          id: found.id,
          code: found.code,
          livemode: found.livemode,
        }
      : { status: "missing" };
  } catch (error) {
    if (stripeErrorKind(error) === "permission")
      return { status: "unreadable" };
    throw new Error("Stripe promotion code lookup temporarily failed");
  }
}

/**
 * The Stripe customers with this exact email (Stripe matches it
 * case-sensitively): two are enough to know it isn't just one.
 */
async function findCustomerByEmail(
  deps: Dependencies,
  connectionId: string,
  email: string,
): Promise<CustomerByEmail> {
  const stripe = await deps.stripeFor(connectionId);
  let found: Stripe.Customer[];
  try {
    ({ data: found } = await stripe.customers.list({ email, limit: 2 }));
  } catch {
    throw new Error("Stripe customer lookup temporarily failed");
  }
  const [only] = found;
  if (!only) return { status: "none" };
  return found.length === 1
    ? { status: "found", id: only.id }
    : { status: "several" };
}

/** A page of the account's customers, with any billing tool's label. */
async function listCustomers(
  deps: Dependencies,
  connectionId: string,
  after: string | null,
): Promise<StripeCustomerPage> {
  const stripe = await deps.stripeFor(connectionId);
  let page: Stripe.ApiList<Stripe.Customer>;
  try {
    page = await stripe.customers.list({
      limit: 100,
      ...(after ? { starting_after: after } : {}),
    });
  } catch {
    throw new Error("Stripe customer listing temporarily failed");
  }
  return {
    customers: page.data.map((customer) => ({
      id: customer.id,
      reference: billingReferenceOf(customer.description),
    })),
    next: page.has_more ? (page.data.at(-1)?.id ?? null) : null,
  };
}

async function verifyCustomer(
  deps: Dependencies,
  connectionId: string,
  customerId: string,
) {
  const stripe = await deps.stripeFor(connectionId);
  try {
    const customer = await stripe.customers.retrieve(customerId);
    return {
      id: customer.id,
      livemode: "livemode" in customer ? customer.livemode : false,
      deleted: customer.deleted === true,
    };
  } catch (error) {
    if (stripeErrorKind(error) === "resource_missing")
      throw new MigrationConflict(
        "Stripe could not find this customer in the connected account and mode. Confirm its billing identity in Customer review.",
      );
    throw new Error("Stripe customer verification temporarily failed");
  }
}
