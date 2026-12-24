import { signupEmailHash } from "@dop/core";
import {
  type Database,
  lockWorkspaceMoney,
  type ProviderEvent,
  providerEvents,
  signups,
} from "@dop/db";
import {
  type JobQueue,
  type JobRegistry,
  jobs,
  queueUsageRecount,
  transactionDb,
} from "@dop/queue";
import { and, asc, eq, gt, gte, isNotNull } from "drizzle-orm";
import { paddleReaders } from "../provider-events/paddle.ts";
import { polarReaders } from "../provider-events/polar.ts";
import { saleInputOf } from "../provider-events/sales.ts";
import {
  type EventFacts,
  type FactDeps,
  factsForEvent,
} from "../stripe-events/facts.ts";
import { handlersFor } from "../stripe-events/handlers.ts";
import type { IsPaused } from "../stripe-events/hold.ts";
import { processingOwner } from "../stripe-events/owner.ts";
import { existingReferral, findCredit } from "./attribute-sale.ts";
import { SIGNUP_GRACE_MS } from "./signup-credit.ts";
import { stripeSale } from "./stripe-sale.ts";

type Deps = FactDeps & {
  db: Database;
  boss: JobQueue;
  paused: IsPaused;
  hashIp: (ip: string) => string;
};
type Job = ReturnType<typeof jobs.signupMatch.payload.parse>;
type Signup = typeof signups.$inferSelect;
const PAGE = 25;

export function registerSignupMatch(runner: JobRegistry, deps: Deps) {
  runner.work(jobs.signupMatch.name, {}, async (batch) => {
    for (const job of batch)
      await matchSignup(deps, jobs.signupMatch.payload.parse(job.data));
  });
}

/** Wait for any payment already posting when the signup committed. A
 * payment that locks second sees the signup itself or retries for history. */
export async function matchSignup(deps: Deps, job: Job) {
  const { db } = deps;
  const [signup] = await db
    .select()
    .from(signups)
    .where(eq(signups.id, job.signupId));
  if (!signup) return;
  if (await deps.paused(signup.workspaceId, new Date()))
    throw new Error("Signup matching paused for billing");
  const events = await db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, signup.workspaceId);
    return tx
      .select()
      .from(providerEvents)
      .where(
        and(
          eq(providerEvents.workspaceId, signup.workspaceId),
          eq(providerEvents.livemode, job.livemode),
          eq(providerEvents.unmatchedEmailHash, signup.emailHash),
          isNotNull(providerEvents.processedAt),
          gte(
            providerEvents.receivedAt,
            new Date(signup.createdAt.getTime() - SIGNUP_GRACE_MS),
          ),
          job.after ? gt(providerEvents.id, job.after) : undefined,
        ),
      )
      .orderBy(asc(providerEvents.id))
      .limit(PAGE);
  });
  for (const event of events) await reconsider(deps, signup, event);
  if (events.length === PAGE)
    await deps.boss.send(jobs.signupMatch.name, {
      ...job,
      after: events.at(-1)?.id,
    });
}

function readSale(
  event: ProviderEvent,
  workspaceId: string,
  facts: EventFacts,
) {
  if (event.provider === "stripe")
    return stripeSale({
      event,
      workspaceId,
      resolvedPromotionCodeIds: facts.resolvedPromotionCodeIds,
    });
  const readers = event.provider === "paddle" ? paddleReaders : polarReaders;
  const sale = readers.sale(event);
  return (
    sale &&
    saleInputOf(
      {
        ...sale,
        customerEmail: sale.customerEmail ?? facts.customerEmail ?? null,
      },
      { workspaceId, event },
    )
  );
}

/** Reuse the original handlers, including history, review and refunds,
 * without reopening an event or replacing any existing customer's credit. */
async function reconsider(deps: Deps, signup: Signup, event: ProviderEvent) {
  const { db, hashIp } = deps;
  const { workspaceId } = signup;
  const owner = await processingOwner(db, event);
  if (owner?.status !== "active" || owner.workspaceId !== workspaceId) return;
  const facts = await factsForEvent(db, event, deps);
  if (!facts.firstPayment || facts.firstPayment === "not_asked") return;
  const sale = readSale(event, workspaceId, facts);
  if (
    !sale?.email ||
    signupEmailHash(workspaceId, sale.email) !== signup.emailHash
  )
    return;
  await db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, workspaceId);
    const active = await processingOwner(tx, event);
    if (
      active?.status !== "active" ||
      active.connectionId !== owner.connectionId
    )
      return;
    if (await existingReferral(tx, sale)) return;
    const credit = await findCredit(tx, {
      ...sale,
      firstPayment: facts.firstPayment,
    });
    if (credit?.source !== "signup" || credit.clickId !== signup.clickId)
      return;
    await handlersFor(event.provider)[event.type]?.({
      db: tx,
      event,
      workspaceId,
      hashIp,
      now: new Date(),
      ...facts,
    });
    await queueUsageRecount(deps.boss, workspaceId, { db: transactionDb(tx) });
  });
}
