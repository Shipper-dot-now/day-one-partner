import type { Logger } from "@dop/logger";
import { jobs, type PgBoss } from "@dop/queue";
import { chargeUsageFees } from "./charges.ts";
import { processBillingEvent } from "./events.ts";
import { type BillingDeps, refreshUsage } from "./usage.ts";

/** Usage is refreshed every hour, a few minutes past it. */
export const BILLING_USAGE_CRON = "5 * * * *";
/** Last month's usage fees go on invoices once a day (UTC). */
export const BILLING_CHARGES_CRON = "0 4 * * *";

/** Our own billing of workspaces: events, usage and monthly fees. */
export async function registerBillingJobs(
  boss: PgBoss,
  deps: BillingDeps & { logger: Logger },
): Promise<void> {
  await boss.work(jobs.billingEvent.name, async (batch) => {
    for (const job of batch) {
      const { eventId } = jobs.billingEvent.payload.parse(job.data);
      const outcome = await processBillingEvent(deps, eventId);
      deps.logger.info({ eventId, outcome }, "billing event job");
    }
  });
  await boss.work(jobs.billingUsage.name, async () => {
    const measured = await refreshUsage(deps, new Date());
    deps.logger.debug(measured, "billing usage");
  });
  await boss.work(jobs.billingCharges.name, async () => {
    const charged = await chargeUsageFees(deps, new Date());
    deps.logger.info(charged, "billing charges");
  });
  await boss.schedule(jobs.billingUsage.name, BILLING_USAGE_CRON);
  await boss.schedule(jobs.billingCharges.name, BILLING_CHARGES_CRON);
}
