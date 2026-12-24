import type { Logger } from "@dop/logger";
import { type JobQueue, type JobRegistry, jobs, schedule } from "@dop/queue";
import { refuseBlockedCountry } from "@dop/stripe";
import type { IsPaused } from "../stripe-events/hold.ts";
import type { ProcessOutcome } from "../stripe-events/process.ts";
import { chargeSavedCard } from "./card.ts";
import { chargeUsageFees } from "./charges.ts";
import { processBillingEvent } from "./events.ts";
import { collectMonthlyFees } from "./fees.ts";
import { sendBillingNotices } from "./notices.ts";
import { movePrices } from "./prices.ts";
import { resumeHeldEvents } from "./resume.ts";
import { type BillingDeps, recountUsage, refreshUsage } from "./usage.ts";

/**
 * Every workspace is measured once a day (UTC); in between, each one is
 * recounted a few minutes after anything changes its revenue.
 */
export const BILLING_USAGE_CRON = "10 2 * * *";
/**
 * Once a day (UTC): last month's percentage fees go on invoices, and every
 * monthly fee due is charged, behind the charge after each recount.
 */
export const BILLING_CHARGES_CRON = "0 4 * * *";
/** Subscribers are moved to a new price within the hour. */
export const BILLING_PRICES_CRON = "20 * * * *";
/** Owners hear about a payment problem within the hour of each step. */
export const BILLING_NOTICES_CRON = "35 * * * *";
/**
 * Held sales are credited as soon as a workspace pays (the payment queues
 * it); once a day, every workspace is checked as a safety net.
 */
export const BILLING_RESUME_CRON = "30 4 * * *";

/** Fees from these jobs are announced and receipted by email. */
const withReceipts = (deps: Deps) => ({ ...deps, notify: deps });

type Deps = BillingDeps & {
  logger: Logger;
  boss: JobQueue;
  webUrl: string;
  paused: IsPaused;
  processEvent: (eventId: string) => Promise<ProcessOutcome>;
};

/** Our own billing of workspaces: events, usage and monthly fees. */
export function registerBillingJobs(runner: JobRegistry, deps: Deps): void {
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
      const now = new Date();
      await recountUsage(deps, { workspaceId, now });
      const fees = await collectMonthlyFees(withReceipts(deps), {
        now,
        workspaceId,
      });
      if (fees.charged || fees.failed) {
        deps.logger.info({ workspaceId, ...fees }, "monthly fee");
      }
    }
  });
  runner.work(jobs.billingCharges.name, {}, async () => {
    const now = new Date();
    const charged = await chargeUsageFees(withReceipts(deps), now);
    const fees = await collectMonthlyFees(withReceipts(deps), { now });
    deps.logger.info({ ...charged, monthlyFees: fees }, "billing charges");
  });
  runner.work(jobs.billingPrices.name, {}, async () => {
    const outcome = await movePrices(deps, new Date());
    deps.logger.info(outcome, "billing prices");
  });
  runner.schedule(schedule(jobs.billingUsage.name, BILLING_USAGE_CRON));
  runner.schedule(schedule(jobs.billingCharges.name, BILLING_CHARGES_CRON));
  runner.schedule(schedule(jobs.billingPrices.name, BILLING_PRICES_CRON));
  registerGraceJobs(runner, deps);
}

const refused = (deps: Deps, workspaceId: string, now: Date) =>
  refuseBlockedCountry(deps.db, deps.billingStripe, {
    workspaceId,
    livemode: deps.livemode,
    now,
  });

/**
 * The grace after a payment problem: owners' emails, unpaid fees tried on
 * a new card, and held sales.
 */
function registerGraceJobs(runner: JobRegistry, deps: Deps): void {
  runner.work(jobs.billingNotices.name, {}, async () => {
    const sent = await sendBillingNotices(deps, new Date());
    deps.logger.info(sent, "billing notices");
  });
  runner.work(jobs.billingResume.name, {}, async (batch) => {
    for (const job of batch) {
      const { workspaceId } = jobs.billingResume.payload.parse(job.data);
      const now = new Date();
      // Queued as a card arrives, Checkout's included: an owner who never
      // comes back to the dashboard has their billing country checked here.
      if (workspaceId && (await refused(deps, workspaceId, now))) continue;
      const outcome = await resumeHeldEvents(
        {
          ...deps,
          process: deps.processEvent,
          collectFees: (id, from) =>
            collectMonthlyFees(withReceipts(deps), {
              now,
              workspaceId: id,
              from,
            }),
        },
        { now, workspaceId },
      );
      if (outcome.resumed) deps.logger.info(outcome, "held sales credited");
    }
  });
  runner.work(jobs.billingCard.name, {}, async (batch) => {
    for (const job of batch) {
      const { workspaceId } = jobs.billingCard.payload.parse(job.data);
      const outcome = await chargeSavedCard(withReceipts(deps), {
        workspaceId,
        now: new Date(),
      });
      deps.logger.info({ workspaceId, ...outcome }, "new card tried");
    }
  });
  runner.schedule(schedule(jobs.billingNotices.name, BILLING_NOTICES_CRON));
  runner.schedule(schedule(jobs.billingResume.name, BILLING_RESUME_CRON));
}
