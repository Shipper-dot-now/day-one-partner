import type { Logger } from "@dop/logger";
import { type JobRegistry, jobs, schedule } from "@dop/queue";
import { chargeUsageFees } from "./charges.ts";
import { processBillingEvent } from "./events.ts";
import { movePrices } from "./prices.ts";
import { type BillingDeps, recountUsage, refreshUsage } from "./usage.ts";

/**
 * Every workspace is measured once a day (UTC); in between, each one is
 * recounted a few minutes after anything changes its revenue.
 */
export const BILLING_USAGE_CRON = "10 2 * * *";
/** Last month's usage fees go on invoices once a day (UTC). */
export const BILLING_CHARGES_CRON = "0 4 * * *";
/** Subscribers are moved to a new price within the hour. */
export const BILLING_PRICES_CRON = "20 * * * *";

/** Our own billing of workspaces: events, usage and monthly fees. */
export function registerBillingJobs(
  runner: JobRegistry,
  deps: BillingDeps & { logger: Logger },
): void {
  runner.work(jobs.billingEvent.name, {}, async (batch) => {
    for (const job of batch) {
      const { eventId } = jobs.billingEvent.payload.parse(job.data);
      const outcome = await processBillingEvent(deps, eventId);
      deps.logger.info({ eventId, outcome }, "billing event job");
    }
  });
  runner.work(jobs.billingUsage.name, {}, async () => {
    const measured = await refreshUsage(deps, new Date());
    deps.logger.info(measured, "billing usage");
  });
  runner.work(jobs.usageRecount.name, {}, async (batch) => {
    for (const job of batch) {
      const { workspaceId } = jobs.usageRecount.payload.parse(job.data);
      await recountUsage(deps, { workspaceId, now: new Date() });
    }
  });
  runner.work(jobs.billingCharges.name, {}, async () => {
    const charged = await chargeUsageFees(deps, new Date());
    deps.logger.info(charged, "billing charges");
  });
  runner.work(jobs.billingPrices.name, {}, async () => {
    const outcome = await movePrices(deps, new Date());
    deps.logger.info(outcome, "billing prices");
  });
  runner.schedule(schedule(jobs.billingUsage.name, BILLING_USAGE_CRON));
  runner.schedule(schedule(jobs.billingCharges.name, BILLING_CHARGES_CRON));
  runner.schedule(schedule(jobs.billingPrices.name, BILLING_PRICES_CRON));
}
