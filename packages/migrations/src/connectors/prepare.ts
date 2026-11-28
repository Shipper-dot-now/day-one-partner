import {
  type Database,
  type Executor,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  migrationConnectors,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, asc, eq, gt } from "drizzle-orm";
import { balanceFingerprint } from "./approval-balances.ts";
import { withConfirmedAttribution } from "./confirmed-attribution.ts";
import { destinationFingerprint } from "./destination.ts";
import { flagDubRewardGroups } from "./dub-groups.ts";
import { applyFirstpromoterRewardOverrides } from "./firstpromoter-overrides.ts";
import { deriveFirstpromoterProgram } from "./firstpromoter-programs.ts";
import { hasSwitched, importedProgram } from "./program-link.ts";
import { canonicalFingerprint, stableRecord } from "./stable-terms.ts";
import {
  checkAuthority,
  connectorWhere,
  enqueueConnector,
  findConnector,
} from "./store.ts";
import { deriveToltProgram } from "./tolt-programs.ts";

/**
 * Records hashed per step. A step reads and hashes them without writing, so
 * its few queries cost the same for 500 records as for one.
 */
const PREPARE_BATCH = 500;

export async function prepareConnector(
  deps: { db: Database; boss: JobQueue },
  item: MigrationConnector,
) {
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    const rows = await tx
      .select()
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          item.cursor
            ? gt(migrationConnectorRecords.id, item.cursor)
            : undefined,
        ),
      )
      .orderBy(asc(migrationConnectorRecords.id))
      .limit(PREPARE_BATCH);
    if (rows.length) {
      let hash = initialHash(item);
      hash = await hashRows(tx, item, rows, hash);
      await enqueueConnector({ tx, boss: deps.boss }, current, {
        fingerprint: hash,
        cursor: rows.at(-1)?.id ?? null,
      });
      return;
    }
    const approval = canonicalFingerprint({
      terms: initialHash(item),
      balances: await balanceFingerprint(tx, item),
    });
    if (item.cutoverAt && approval === item.approvedFingerprint) {
      await enqueueConnector({ tx, boss: deps.boss }, current, {
        phase: "programs",
        cursor: null,
        fingerprint: approval,
      });
      return;
    }
    await tx
      .update(migrationConnectors)
      .set({
        fingerprint: approval,
        status: "ready",
        phase: "discover",
        // An import that already switched keeps its cutover while its
        // refreshed totals wait to be applied (refresh.ts): balances stay
        // as of that moment.
        cutoverAt: item.notifiedAt ? item.cutoverAt : null,
        approvedByUserId: null,
        cursor: null,
        error: item.approvedFingerprint
          ? "Reward terms or unpaid balances changed since the summary. Review the updated totals and switch again."
          : null,
        updatedAt: new Date(),
      })
      .where(connectorWhere(item));
  });
}

function initialHash(item: MigrationConnector) {
  return (
    item.fingerprint ??
    canonicalFingerprint({
      source: item.source,
      sourceAccount: item.sourceAccount,
      livemode: item.livemode,
    })
  );
}

async function hashRows(
  tx: Executor,
  item: MigrationConnector,
  rows: MigrationConnectorRecord[],
  initial: string,
) {
  let hash = initial;
  for (const row of rows) {
    // Approval covers reward terms and money (added at the end), not every
    // record: affiliates and referrals keep changing in a live source.
    if (row.data.kind !== "program") continue;
    const customRates = await deriveProgram(tx, item, row);
    hash = canonicalFingerprint({
      previous: hash,
      data: stableRecord(row.data),
      destination: row.destinationId,
      // Promoters' own rewards are reward terms too: approval covers them.
      ...(customRates.length ? { customRates } : {}),
    });
  }

  return hash;
}

/** Works out a source program's terms, in place, and stores them. */
async function deriveProgram(
  tx: Executor,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
) {
  if (row.data.kind !== "program") return [];
  const previousTerms = row.data.termsFingerprint;
  row.data = await deriveToltProgram(tx, item, row.data);
  row.data = await deriveFirstpromoterProgram(tx, item, row.data);
  const customRates = await applyFirstpromoterRewardOverrides(
    tx,
    item,
    row.data,
  );
  row.data = await flagDubRewardGroups(tx, item, row.data);
  row.data = withConfirmedAttribution(row.data, row.confirmedAttribution);
  if (hasSwitched(item)) {
    await keepImportedProgram(tx, item, row);
  } else if (row.data.termsFingerprint !== previousTerms) {
    row.destinationId = null;
    row.destinationFingerprint = null;
  }
  await tx
    .update(migrationConnectorRecords)
    .set({
      data: row.data,
      issues: row.destinationId ? [] : row.data.issues,
      destinationId: row.destinationId,
      destinationFingerprint: row.destinationFingerprint,
    })
    .where(eq(migrationConnectorRecords.id, row.id));
  return customRates;
}

/**
 * After the switch a source program stays with the program it was imported
 * into, even when its source terms read differently now. One that lost it
 * gets it back from the import's permanent record.
 */
async function keepImportedProgram(
  tx: Executor,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
) {
  if (row.destinationId) return;
  const program = await importedProgram(tx, item, row.externalId);
  if (!program) return;
  row.destinationId = program.id;
  row.destinationFingerprint = destinationFingerprint(program);
}
