import {
  commissions,
  createDb,
  ledgerEntries,
  payoutBatches,
  payoutProfiles,
  payouts,
  programs,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { createJobQueue, jobs } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { seedProgram } from "../test/fixtures.ts";
import { sendCommissionEmails } from "./commission-emails.ts";
import { sendPayoutReminders } from "./payout-reminders.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const boss = createJobQueue(db);
const DAY = 86_400_000;
// The real time: emails expire a few days after `now`, and the queue
// refuses any whose expiry has already passed on the real clock.
const now = new Date();

beforeEach(() => resetDatabase(url));
afterAll(async () => {
  await close();
});

const deps = () => ({
  db,
  boss,
  webUrl: "https://app.example.test",
  livemode: false,
});

/** Queued emails' payloads, oldest first. */
async function queued(): Promise<Email[]> {
  const found = await boss.findJobs<Email>(jobs.email.name);
  return found
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((job) => job.data);
}

async function commission(
  seeded: Awaited<ReturnType<typeof seedProgram>>,
  input: {
    amount: bigint;
    createdDaysAgo?: number;
    /** When the sale was paid, if not when it was recorded (a backfill). */
    paidDaysAgo?: number;
    review?: "clear" | "held" | "rejected";
  },
) {
  const created = new Date(now.getTime() - (input.createdDaysAgo ?? 0) * DAY);
  const [referral] = await db
    .insert(referrals)
    .values({
      workspaceId: seeded.workspaceId,
      programId: seeded.program.id,
      affiliateId: seeded.affiliate.id,
      livemode: false,
      stripeCustomerId: `cus_${crypto.randomUUID()}`,
      source: "checkout",
    })
    .returning();
  if (!referral) throw new Error("no referral");
  const [row] = await db
    .insert(commissions)
    .values({
      workspaceId: seeded.workspaceId,
      programId: seeded.program.id,
      affiliateId: seeded.affiliate.id,
      referralId: referral.id,
      livemode: false,
      stripeInvoiceId: `in_${crypto.randomUUID()}`,
      paidAmount: input.amount * 5n,
      baseAmount: input.amount * 5n,
      saleCurrency: "USD",
      amount: input.amount,
      currency: "USD",
      rule: {},
      // Paid when recorded; already past its hold, so payable too.
      paidAt:
        input.paidDaysAgo === undefined
          ? created
          : new Date(now.getTime() - input.paidDaysAgo * DAY),
      dueAt: new Date(created.getTime() - 10 * DAY),
      review: input.review ?? "clear",
      createdAt: created,
    })
    .returning();
  if (!row) throw new Error("no commission");
  await db.insert(ledgerEntries).values({
    workspaceId: seeded.workspaceId,
    livemode: false,
    affiliateId: seeded.affiliate.id,
    commissionId: row.id,
    kind: "earned",
    amount: input.amount,
    currency: "USD",
    idempotencyKey: `earned:${row.id}`,
  });
  return row;
}

describe("commission emails", () => {
  it("stays quiet about old sales recorded late, like a backfill", async () => {
    const seeded = await seedProgram(db);
    await commission(seeded, { amount: 980n, paidDaysAgo: 30 });
    expect(await sendCommissionEmails(deps(), now)).toEqual({
      emails: 0,
      commissions: 0,
    });
  });

  it("sends one email per promoter for new sales, then never again", async () => {
    const seeded = await seedProgram(db);
    await commission(seeded, { amount: 980n });
    await commission(seeded, { amount: 1_960n });
    await commission(seeded, { amount: 500n, review: "held" });
    await commission(seeded, { amount: 700n, createdDaysAgo: 30 });

    expect(await sendCommissionEmails(deps(), now)).toEqual({
      emails: 1,
      commissions: 2,
    });
    const [email, ...rest] = await queued();
    expect(rest).toEqual([]);
    expect(email?.template).toEqual({
      kind: "commission-earned",
      name: "Test User",
      programName: "Acme Partners",
      amount: "$29.40",
      sales: 2,
      actionUrl: "https://app.example.test/portal",
    });

    expect(await sendCommissionEmails(deps(), now)).toEqual({
      emails: 0,
      commissions: 0,
    });
  });

  it("emails nobody while the program's emails are off, nor once they're back on", async () => {
    // The company is trying an import out: affiliates mustn't hear from us.
    const seeded = await seedProgram(db, {
      program: { commissionEmails: false },
    });
    await commission(seeded, { amount: 980n });
    expect(await sendCommissionEmails(deps(), now)).toEqual({
      emails: 0,
      commissions: 0,
    });
    expect(await queued()).toEqual([]);

    await db
      .update(programs)
      .set({ commissionEmails: true })
      .where(eq(programs.id, seeded.program.id));
    await sendCommissionEmails(deps(), now);
    expect(await queued()).toEqual([]);

    await commission(seeded, { amount: 1_960n });
    await sendCommissionEmails(deps(), now);
    expect((await queued()).map((email) => email.template)).toEqual([
      expect.objectContaining({ amount: "$19.60", sales: 1 }),
    ]);
  });

  it("announces a held commission once the company approves it", async () => {
    const seeded = await seedProgram(db);
    const held = await commission(seeded, { amount: 980n, review: "held" });
    await sendCommissionEmails(deps(), now);
    expect(await queued()).toEqual([]);

    await db
      .update(commissions)
      .set({ review: "clear", reviewedAt: now })
      .where(eq(commissions.id, held.id));
    await sendCommissionEmails(deps(), now);
    expect((await queued())[0]?.template).toMatchObject({
      kind: "commission-earned",
      amount: "$9.80",
      sales: 1,
    });
  });
});

describe("payout reminders", () => {
  async function readyToPay() {
    const seeded = await seedProgram(db);
    await commission(seeded, { amount: 12_000n });
    await db.insert(payoutProfiles).values({
      userId: seeded.userId,
      method: "paypal",
      email: "ada@pay.test",
      accountName: "Ada",
    });
    return seeded;
  }

  it("reminds the workspace's admins at most once a week", async () => {
    await readyToPay();
    expect(await sendPayoutReminders(deps(), now)).toEqual({ reminded: 1 });
    const [email] = await queued();
    expect(email?.template).toMatchObject({
      kind: "payouts-due",
      workspaceName: "Test Workspace",
      promoters: 1,
      amount: "$120.00",
    });
    expect(email?.template.actionUrl).toMatch(
      /^https:\/\/app\.example\.test\/workspaces\/org_.+\/payouts$/,
    );

    const later = (days: number) => new Date(now.getTime() + days * DAY);
    expect(await sendPayoutReminders(deps(), later(3))).toEqual({
      reminded: 0,
    });
    expect(await sendPayoutReminders(deps(), later(8))).toEqual({
      reminded: 1,
    });
  });

  it("stays quiet when nobody can be paid yet", async () => {
    const seeded = await seedProgram(db);
    await commission(seeded, { amount: 12_000n });
    expect(await sendPayoutReminders(deps(), now)).toEqual({ reminded: 0 });
  });

  it("stays quiet while the money is already in an open payout", async () => {
    const seeded = await readyToPay();
    const [batch] = await db
      .insert(payoutBatches)
      .values({ workspaceId: seeded.workspaceId, livemode: false })
      .returning();
    if (!batch) throw new Error("no batch");
    await db.insert(payouts).values({
      workspaceId: seeded.workspaceId,
      batchId: batch.id,
      affiliateId: seeded.affiliate.id,
      livemode: false,
      amount: 12_000n,
      currency: "USD",
      method: "paypal",
      recipientEmail: "ada@pay.test",
      recipientName: "Ada",
    });
    expect(await sendPayoutReminders(deps(), now)).toEqual({ reminded: 0 });
  });
});
