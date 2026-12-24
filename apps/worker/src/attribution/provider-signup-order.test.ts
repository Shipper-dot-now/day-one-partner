import { signupEmailHash } from "@dop/core";
import { createDb, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { allCommissions, netOf } from "../test/commission-harness.ts";
import { addBea } from "../test/fixtures.ts";
import {
  deliverProvider,
  paddleTransaction,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const email = "buyer@example.com";
const now = Math.floor(Date.now() / 1000);

it.each(["paddle", "polar"] as const)(
  "uses the earliest eligible %s sale after an unmatched purchase",
  async (provider) => {
    const seed = await seedProviderProgram(db, provider, {
      clickedDaysAgo: 1,
      program: { commissionDuration: "lifetime" },
    });
    const bea = await addBea(db, seed);
    await db.insert(signups).values({
      workspaceId: seed.workspaceId,
      clickId: seed.click.id,
      emailHash: signupEmailHash(seed.workspaceId, email),
      createdAt: new Date((now - 60) * 1000),
    });
    const data = (id: string, seconds: number, tag: boolean) => {
      const paidAt = new Date((now + seconds) * 1000);
      const metadata = tag ? { dop_referral: "bea" } : {};
      if (provider === "paddle")
        return paddleTransaction({ id, paidAt, custom_data: metadata });
      return polarOrder({
        id,
        created_at: paidAt.toISOString(),
        metadata,
        customer: {
          email: id === "first" ? "other@example.com" : email,
          metadata: {},
        },
      });
    };
    const first = data("first", -30, false);
    const last = data("last", 30, false);
    const middle = data("middle", 0, true);
    const type = provider === "paddle" ? "transaction.completed" : "order.paid";
    for (const payment of [first, last, middle]) {
      await deliverProvider(db, {
        provider,
        type,
        data: payment,
        history: [first, middle, last],
        customerEmail: payment === first ? "other@example.com" : email,
      });
    }
    const rows = await allCommissions(db);
    expect(rows.filter((row) => row.affiliateId === bea.id)).toHaveLength(3);
    const old = rows.filter((row) => row.affiliateId === seed.affiliate.id);
    expect(old).toHaveLength(2);
    for (const row of old) expect(await netOf(db, row.id)).toBe(0n);
  },
);
