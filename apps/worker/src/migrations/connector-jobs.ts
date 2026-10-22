import type { Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import { MigrationConflict } from "@dop/migrations/background";
import { processConnector } from "@dop/migrations/connectors";
import { jobs, type PgBoss } from "@dop/queue";
import { type Stripe, stripeErrorKind, type TokenCipher } from "@dop/stripe";
import { connectorJobError } from "./connector-errors.ts";

type Dependencies = {
  db: Database;
  boss: PgBoss;
  logger: Logger;
  cipher: TokenCipher;
  webUrl: string;
  stripeFor: (connectionId: string) => Promise<Stripe>;
  fetch?: typeof fetch;
};
export async function registerConnectorJobs(boss: PgBoss, deps: Dependencies) {
  await boss.work(
    jobs.migrationConnector.name,
    { includeMetadata: true, localConcurrency: 2, pollingIntervalSeconds: 1 },
    async (batch) => {
      for (const job of batch) {
        const input = jobs.migrationConnector.payload.parse(job.data);
        try {
          await processConnector(
            {
              ...deps,
              decrypt: deps.cipher.decrypt,
              verifyStripeCustomer: (connectionId, customerId) =>
                verifyCustomer(deps, connectionId, customerId),
            },
            input,
            job.signal,
          );
        } catch (error) {
          await connectorJobError(deps, { ...job, data: input }, error);
        }
      }
    },
  );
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
