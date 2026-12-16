import {
  companyEmails,
  type Database,
  type Executor,
  type MigrationConnector,
  migrationConnectors,
} from "@dop/db";
import { enqueueEmail, type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { MigrationConflict } from "../records.ts";
import {
  affiliatesToTell,
  nextRecipients,
  TELL_PAGE,
} from "./affiliates-to-tell.ts";
import { connectorStatus } from "./status.ts";
import {
  type ConnectorDeps,
  type ConnectorScope,
  checkAuthority,
  findConnector,
} from "./store.ts";

/** How long an email may wait to be delivered, as for approvals. */
const DELIVERY_WINDOW_MS = 7 * 24 * 3600_000;

/** Whether this source account's affiliates were already told, by any import of it. */
async function alreadyTold(tx: Executor, item: MigrationConnector) {
  const [told] = await tx
    .select({ at: migrationConnectors.affiliatesToldAt })
    .from(migrationConnectors)
    .where(
      and(
        eq(migrationConnectors.workspaceId, item.workspaceId),
        eq(migrationConnectors.source, item.source),
        eq(migrationConnectors.sourceAccount, item.sourceAccount ?? ""),
        eq(migrationConnectors.livemode, item.livemode),
        isNotNull(migrationConnectors.affiliatesToldAt),
      ),
    )
    .limit(1);
  return told?.at ?? null;
}

/**
 * Emails the affiliates a finished import brought in their new dashboard
 * link, from the company: once per source account, never twice to anyone.
 * The import is marked told and the first page queued together; the
 * emails go out from the worker (tellAffiliatesStep).
 */
export async function tellAffiliates(
  deps: ConnectorDeps,
  scope: ConnectorScope,
) {
  await deps.db.transaction(async (tx) => {
    const item = await findConnector(tx, scope);
    await checkAuthority(tx, { ...item, approvedByUserId: scope.userId });
    if (
      !item.cutoverAt ||
      !item.notifiedAt ||
      !["attention", "completed"].includes(item.status)
    )
      throw new MigrationConflict("Wait for the import to finish first.");
    const told = await alreadyTold(tx, item);
    if (told)
      throw new MigrationConflict(
        `Your affiliates were already emailed on ${told.toISOString().slice(0, 10)}.`,
      );
    if (!(await affiliatesToTell(tx, item)))
      throw new MigrationConflict("This import has no approved affiliates.");
    const now = new Date();
    const [marked] = await tx
      .update(migrationConnectors)
      .set({
        affiliatesToldAt: now,
        affiliatesToldByUserId: scope.userId,
        updatedAt: now,
      })
      .where(
        and(
          eq(migrationConnectors.id, item.id),
          eq(migrationConnectors.workspaceId, item.workspaceId),
          isNull(migrationConnectors.affiliatesToldAt),
        ),
      )
      .returning({ id: migrationConnectors.id });
    if (!marked)
      throw new MigrationConflict("Your affiliates are already being emailed.");
    await deps.boss.send(
      jobs.migrationTellAffiliates.name,
      { connectorId: item.id, after: null },
      { db: transactionDb(tx) },
    );
  });
  return connectorStatus(deps.db, scope);
}

/**
 * One page of "Tell your affiliates": queues the next people's emails and
 * the page after, in one transaction, so a retried page never emails
 * anyone twice.
 */
export async function tellAffiliatesStep(
  deps: { db: Database; boss: JobQueue; webUrl: string },
  input: { connectorId: string; after: string | null },
) {
  await deps.db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(migrationConnectors)
      .where(eq(migrationConnectors.id, input.connectorId));
    if (!item?.affiliatesToldAt) return;
    const page = await nextRecipients(tx, item, input.after);
    if (!page.length) return;
    const company = await companyEmails(tx, {
      workspaceId: item.workspaceId,
      webUrl: deps.webUrl,
    });
    const expiresAt = new Date(Date.now() + DELIVERY_WINDOW_MS).toISOString();
    for (const person of page)
      await enqueueEmail(
        deps.boss,
        {
          to: person.email,
          sender: company.sender,
          expiresAt,
          template: {
            kind: "program-moved",
            name: person.name,
            companyName: company.sender.name,
            actionUrl: company.portalUrl,
          },
        },
        { db: transactionDb(tx) },
      );
    const last = page.at(-1);
    if (page.length === TELL_PAGE && last)
      await deps.boss.send(
        jobs.migrationTellAffiliates.name,
        { connectorId: item.id, after: last.id },
        { db: transactionDb(tx) },
      );
  });
}
