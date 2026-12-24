import {
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  lockWorkspaceMoney,
} from "@dop/db";
import { MigrationConflict } from "@dop/migrations/records";
import { type JobRegistry, jobs, type RunningJob } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import {
  customerAdjustment,
  scanCustomerAdjustments,
} from "./customer-adjust.ts";
import {
  activationConnection,
  activationRow,
  type CustomerActivationDeps,
} from "./customer-context.ts";
import { earnCustomerBatch } from "./customer-earn.ts";
import { customerEarnHistory } from "./customer-earn-history.ts";
import { activationCaptures, customerEvents } from "./customer-events.ts";
import { scanCustomerPayments } from "./customer-scan.ts";
import {
  linkCustomerInvoice,
  nextCustomerStep,
  stageCustomerPayment,
} from "./customer-store.ts";

type Next = {
  phase: ImportedCustomer["catchupPhase"];
  cursor: string | null;
} | null;
type Action = (tx: Executor, row: ImportedCustomer) => Promise<Next>;
async function prepareAction(
  deps: CustomerActivationDeps,
  row: ImportedCustomer,
): Promise<Action> {
  if (row.catchupPhase === "earn") {
    const initialPaymentHistory = await customerEarnHistory({
      db: deps.db,
      row,
      stripe: async () =>
        deps.stripeFor((await activationConnection(deps.db, row)).id),
    });
    return (tx, current) =>
      earnCustomerBatch(tx, current, {
        hashIp: deps.hashIp,
        initialPaymentHistory,
      });
  }
  const connection = await activationConnection(deps.db, row);
  if (row.catchupPhase === "events") {
    const origins = await activationCaptures(deps, row, connection.id);
    return (tx, current) => customerEvents(tx, current, origins);
  }
  const stripe = await deps.stripeFor(connection.id);
  if (["invoices", "checkouts"].includes(row.catchupPhase)) {
    const page = await scanCustomerPayments(stripe, row);
    return async (tx, current) => {
      for (const payment of page.payments)
        await stageCustomerPayment(tx, current, payment);
      for (const link of page.links)
        await linkCustomerInvoice(tx, current, link);
      return { phase: page.phase, cursor: page.cursor };
    };
  }
  const page = await scanCustomerAdjustments(stripe, row);
  return async (tx, current) => {
    for (const raw of page.data)
      await customerAdjustment(tx, current, { kind: page.kind, raw });
    return { phase: page.phase, cursor: page.cursor };
  };
}
export async function processCustomerActivation(
  deps: CustomerActivationDeps,
  input: { customerId: string; step: number },
  signal: AbortSignal,
) {
  const snapshot = await activationRow(deps.db, input);
  if (!snapshot) return;
  const connection = await activationConnection(deps.db, snapshot);
  const action = await prepareAction(deps, snapshot);
  signal.throwIfAborted();
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, snapshot.workspaceId);
    const current = await activationRow(tx, input);
    if (!current) return;
    const freshConnection = await activationConnection(tx, current);
    if (
      freshConnection.id !== connection.id ||
      freshConnection.connectedAt.getTime() !== connection.connectedAt.getTime()
    )
      throw new MigrationConflict(
        "The Stripe connection changed. Review activation again.",
      );
    const next = await action(tx, current);
    signal.throwIfAborted();
    if (next) await nextCustomerStep(tx, deps.boss, current, next);
  });
}
export function registerCustomerActivationJobs(
  runner: JobRegistry,
  deps: CustomerActivationDeps,
) {
  runner.work(
    jobs.migrationCustomerActivation.name,
    { localConcurrency: 2, pollingIntervalSeconds: 1 },
    async (batch) => {
      for (const job of batch)
        await customerActivationJob(deps, {
          ...job,
          data: jobs.migrationCustomerActivation.payload.parse(job.data),
        });
    },
  );
}

async function customerActivationJob(
  deps: CustomerActivationDeps,
  job: RunningJob<{ customerId: string; step: number }>,
) {
  const input = jobs.migrationCustomerActivation.payload.parse(job.data);
  try {
    await processCustomerActivation(deps, input, job.signal);
  } catch (error) {
    const permanent = error instanceof MigrationConflict;
    if (permanent || job.retryCount >= job.retryLimit)
      await deps.db
        .update(importedCustomers)
        .set({
          activationStatus: "failed",
          activationError: permanent
            ? error.message
            : "Stripe catch-up was interrupted. Retry activation to continue from the saved position.",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(importedCustomers.id, input.customerId),
            eq(importedCustomers.catchupStep, input.step),
            eq(importedCustomers.activationStatus, "queued"),
          ),
        );
    deps.logger.warn(
      { customerId: input.customerId, step: input.step, permanent },
      "Customer activation attempt failed",
    );
    if (!permanent) throw new Error("Customer activation failed");
  }
}
