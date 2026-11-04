import {
  type Database,
  type MigrationConnector,
  migrationConnectors,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { eq } from "drizzle-orm";
import {
  activateConnectorCustomer,
  type BillingVerifier,
} from "./activation.ts";
import { commitConnectorBalances } from "./balances.ts";
import {
  matchBillingReferences,
  type StripeCustomerLister,
} from "./billing-references.ts";
import { assignConnectorCodes, type PromotionCodeFinder } from "./codes.ts";
import { commitConnectorBatch } from "./commit.ts";
import { discoverPage } from "./discovery.ts";
import { finishConnector } from "./finish.ts";
import { prepareConnector } from "./prepare.ts";
import { reconcileSourceSnapshot } from "./reconcile.ts";
import type { CustomerEmailFinder } from "./stripe-identity.ts";
export type ConnectorWorkerDeps = {
  db: Database;
  boss: JobQueue;
  decrypt: (value: string) => string;
  verifyStripeCustomer: BillingVerifier;
  findStripeCustomerByEmail: CustomerEmailFinder;
  listStripeCustomers: StripeCustomerLister;
  findStripePromotionCode: PromotionCodeFinder;
  webUrl: string;
  fetch?: typeof fetch;
};
/** Runs the connector's current step; the phase it ran, or null if none. */
export async function processConnector(
  deps: ConnectorWorkerDeps,
  input: { connectorId: string; step: number },
  signal: AbortSignal,
) {
  const [item] = await deps.db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, input.connectorId));
  if (
    !item ||
    item.step !== input.step ||
    !["discovering", "switching"].includes(item.status) ||
    signal.aborted
  )
    return null;
  await runPhase(deps, item, signal);
  return item.phase;
}

function runPhase(
  deps: ConnectorWorkerDeps,
  item: MigrationConnector,
  signal: AbortSignal,
) {
  if (item.phase === "discover") return discoverPage(deps, item, signal);
  if (item.phase === "reconcile") return reconcileSourceSnapshot(deps, item);
  if (item.phase === "prepare") return prepareConnector(deps, item);
  if (["programs", "promoters", "customers"].includes(item.phase))
    return commitConnectorBatch(deps, item);
  if (item.phase === "codes") return assignConnectorCodes(deps, item);
  if (item.phase === "balances") return commitConnectorBalances(deps, item);
  if (item.phase === "billing") return matchBillingReferences(deps, item);
  if (item.phase === "activate") return activateConnectorCustomer(deps, item);
  return finishConnector(deps, item);
}
