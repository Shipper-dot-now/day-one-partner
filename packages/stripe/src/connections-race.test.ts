import { randomBytes } from "node:crypto";
import { createDb, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import {
  createConnectionStore,
  StripeAccountInUseError,
} from "./connections.ts";
import type { StripeAppOAuth } from "./oauth.ts";
import { createTokenCipher } from "./token-cipher.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 4 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const unused = () => Promise.reject(new Error("unused"));
const oauth: StripeAppOAuth = {
  authorizeUrl: () => "unused",
  exchangeCode: unused,
  refresh: unused,
};
const store = () => createConnectionStore({ db, cipher, oauth });

beforeEach(() => resetDatabase(url));
afterAll(() => close());

it("refuses the second of two workspaces connecting the same account at once", async () => {
  const first = await seedWorkspace(db);
  const second = await seedWorkspace(db);

  // The first workspace's connection is written but not yet committed, so
  // the second save's check finds nothing and its insert waits on the
  // unique index. Committing then makes that insert fail.
  const outcome = await db.transaction(async (tx) => {
    await tx.insert(stripeConnections).values({
      workspaceId: first.workspaceId,
      stripeAccountId: "acct_1",
      livemode: false,
      method: "restricted_key",
      apiKeyCiphertext: cipher.encrypt("rk_test_first"),
    });
    const racing = store()
      .saveKey({
        ...second,
        stripeAccountId: "acct_1",
        livemode: false,
        apiKey: "rk_test_second",
        eventsCursor: null,
      })
      .then(
        () => null,
        (error: unknown) => error,
      );
    await waitForLockWait();
    // Wrapped, so the transaction commits instead of waiting on the save.
    return { racing };
  });

  expect(await outcome.racing).toBeInstanceOf(StripeAccountInUseError);
});

/** Resolves once some query in this database is waiting on a lock. */
async function waitForLockWait() {
  for (let attempt = 0; attempt < 200; attempt++) {
    const waiting = await db.execute(
      sql`select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (waiting.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("No query started waiting on a lock");
}
