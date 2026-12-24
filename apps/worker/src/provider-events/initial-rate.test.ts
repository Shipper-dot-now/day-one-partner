import { signupEmailHash } from "@dop/core";
import { createDb, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { allCommissions } from "../test/commission-harness.ts";
import {
  deliverProvider,
  paddleTransaction,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const initialRate = {
  program: {
    commissionDuration: "lifetime",
    commissionInitialBasisPoints: 5_000,
    commissionInitialPayments: 1,
  },
} as const;

const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000);

/** One provider's payments, and the customer's whole history of them. */
const providers = {
  paddle: {
    type: "transaction.completed",
    first: 5_000n,
    later: 2_000n,
    payment: (id: string, paidAt: Date, referral: string | null) =>
      paddleTransaction({
        id,
        paidAt,
        custom_data: referral ? { dop_referral: referral } : null,
      }),
  },
  polar: {
    type: "order.paid",
    first: 4_500n,
    later: 1_800n,
    payment: (id: string, paidAt: Date, referral: string | null) =>
      polarOrder({
        id,
        created_at: paidAt.toISOString(),
        metadata: referral ? { dop_referral: referral } : {},
      }),
  },
} as const;

describe.each(["paddle", "polar"] as const)("an initial rate on %s", (name) => {
  const provider = providers[name];

  it("pays it on the first payment and the usual rate after", async () => {
    const { click } = await seedProviderProgram(db, name, initialRate);
    const first = provider.payment("pay_1", soon(1), click.id);
    const second = provider.payment("pay_2", soon(2), click.id);
    const history = [second, first];
    const send = (data: Record<string, unknown>) =>
      deliverProvider(db, {
        provider: name,
        type: provider.type,
        data,
        history,
      });
    // The later payment's event arrives first.
    await send(second);
    await send(first);
    await send(second);
    expect((await allCommissions(db)).map((row) => row.amount)).toEqual([
      provider.first,
      provider.later,
    ]);
  });

  it("counts payments made before we were connected", async () => {
    const { click } = await seedProviderProgram(db, name, initialRate);
    const data = provider.payment("pay_2", soon(1), click.id);
    await deliverProvider(db, {
      provider: name,
      type: provider.type,
      data,
      history: [provider.payment("pay_0", soon(-90 * 24 * 60), null), data],
    });
    expect(await allCommissions(db)).toMatchObject([
      { amount: provider.later },
    ]);
  });

  it("finds a customer credited only by their sign-up", async () => {
    const { workspaceId, click } = await seedProviderProgram(
      db,
      name,
      initialRate,
    );
    await db.insert(signups).values({
      workspaceId,
      clickId: click.id,
      emailHash: signupEmailHash(workspaceId, "buyer@example.com"),
    });
    const data = provider.payment("pay_1", soon(1), null);
    await deliverProvider(db, {
      provider: name,
      type: provider.type,
      data,
      customerEmail: "buyer@example.com",
      history: [data],
    });
    expect(await allCommissions(db)).toMatchObject([
      { amount: provider.first },
    ]);
  });

  it("asks for no history when the rate is the same every time", async () => {
    const { click } = await seedProviderProgram(db, name);
    await deliverProvider(db, {
      provider: name,
      type: provider.type,
      data: provider.payment("pay_1", soon(1), click.id),
    });
    expect(await allCommissions(db)).toMatchObject([
      { amount: provider.later },
    ]);
  });

  it("waits, crediting nothing, while the history can't be read", async () => {
    const { click } = await seedProviderProgram(db, name, initialRate);
    await expect(
      deliverProvider(db, {
        provider: name,
        type: provider.type,
        data: provider.payment("pay_1", soon(1), click.id),
      }),
    ).rejects.toThrow("payment history");
    expect(await allCommissions(db)).toHaveLength(0);
  });
});
