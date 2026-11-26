import { billingMonth } from "@dop/core";
import { createDb } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { POLAR_DISPUTE_EVENT } from "../provider-events/polar.ts";
import {
  deliverProvider,
  paddleAdjustment,
  paddleTransaction,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { totalRevenue } from "./total-revenue.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });

beforeEach(() => resetDatabase(url));
afterAll(() => close());

const thisMonth = () => billingMonth(new Date());

describe("total revenue from Paddle and Polar", () => {
  it("counts each payment once, tax included, less approved refunds", async () => {
    const { workspaceId } = await seedProviderProgram(db, "paddle");
    const paddle = (type: string, data: Record<string, unknown>) =>
      deliverProvider(db, { provider: "paddle", type, data });
    await paddle("transaction.completed", paddleTransaction());
    await paddle("transaction.completed", paddleTransaction());
    await paddle(
      "transaction.completed",
      paddleTransaction({ id: "txn_2", customer_id: "ctm_2" }),
    );
    await paddle(
      "adjustment.created",
      paddleAdjustment({ status: "pending_approval" }),
    );
    await paddle("adjustment.updated", paddleAdjustment());

    const revenue = await totalRevenue(db, {
      workspaceId,
      livemode: false,
      month: thisMonth(),
    });
    // Two payments of 120.00, less a 60.00 refund.
    expect(revenue.get("EUR")).toBe(18_000n);
  });

  it("takes out a lost Polar dispute and puts back a won one", async () => {
    const { workspaceId } = await seedProviderProgram(db, "polar");
    const polar = (type: string, data: Record<string, unknown>) =>
      deliverProvider(db, { provider: "polar", type, data });
    await polar("order.paid", polarOrder());
    const dispute = {
      id: "dispute-1",
      status: "lost",
      order_id: "order-1",
      amount: 9000,
      tax_amount: 1800,
      currency: "usd",
    };
    await polar(POLAR_DISPUTE_EVENT, dispute);
    const month = thisMonth();
    const lost = await totalRevenue(db, {
      workspaceId,
      livemode: false,
      month,
    });
    expect(lost.get("USD")).toBe(0n);

    await polar(POLAR_DISPUTE_EVENT, { ...dispute, status: "won" });
    const won = await totalRevenue(db, { workspaceId, livemode: false, month });
    expect(won.get("USD")).toBe(10_800n);
  });
});
