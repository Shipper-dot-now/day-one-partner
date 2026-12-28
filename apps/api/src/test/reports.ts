import {
  clicks,
  commissions,
  ledgerEntries,
  referralCodes,
  referrals,
} from "@dop/db";
import { eq } from "drizzle-orm";
import { createWorkspace, signUp, type TestApp } from "./harness.ts";
import { asUser, newProgram } from "./programs.ts";

let app: () => TestApp = () => {
  throw new Error("call reportFixtures first");
};

/** A company with one approved affiliate, "ada-lovelace". */
async function company() {
  const cookie = await signUp(app().app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    app().app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = (await (
    await app().app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram({ approval: "auto" })),
    )
  ).json()) as { id: string; slug: string };
  const affiliateCookie = await signUp(
    app().app,
    `ada-${crypto.randomUUID()}@x.test`,
    "Ada Lovelace",
  );
  const membership = (await (
    await app().app.request(
      `/v1/programs/${program.slug}/applications`,
      asUser(affiliateCookie, "POST", {}),
    )
  ).json()) as { id: string };
  const [code] = await app()
    .deps.db.select({ id: referralCodes.id })
    .from(referralCodes)
    .where(eq(referralCodes.affiliateId, membership.id));
  if (!code) throw new Error("no referral code");
  return {
    cookie,
    affiliateCookie,
    workspaceId,
    programId: program.id,
    affiliateId: membership.id,
    codeId: code.id,
  };
}

function addClick(
  co: ReportCompany,
  input: { at: string; referrer?: string; url?: string },
) {
  return app()
    .deps.db.insert(clicks)
    .values({
      workspaceId: co.workspaceId,
      programId: co.programId,
      affiliateId: co.affiliateId,
      referralCodeId: co.codeId,
      referrer: input.referrer ?? null,
      landingUrl: input.url ?? null,
      createdAt: new Date(input.at),
    })
    .returning();
}

async function addCustomer(
  co: ReportCompany,
  input: { at: string; clickId?: string; livemode?: boolean },
) {
  const [row] = await app()
    .deps.db.insert(referrals)
    .values({
      workspaceId: co.workspaceId,
      programId: co.programId,
      affiliateId: co.affiliateId,
      clickId: input.clickId ?? null,
      livemode: input.livemode ?? false,
      stripeCustomerId: `cus_${crypto.randomUUID()}`,
      source: input.clickId ? "checkout" : "promotion_code",
      createdAt: new Date(input.at),
    })
    .returning();
  if (!row) throw new Error("no referral");
  return row;
}

/** One commissioned payment: the sale is five times the commission. */
async function addPayment(
  co: ReportCompany,
  input: {
    referralId: string;
    at: string;
    amount: bigint;
    refunded?: bigint;
  },
) {
  const paidAt = new Date(input.at);
  const [commission] = await app()
    .deps.db.insert(commissions)
    .values({
      workspaceId: co.workspaceId,
      programId: co.programId,
      affiliateId: co.affiliateId,
      referralId: input.referralId,
      livemode: false,
      stripeInvoiceId: `in_${crypto.randomUUID()}`,
      paidAmount: input.amount * 5n,
      baseAmount: input.amount * 5n,
      saleCurrency: "USD",
      amount: input.amount,
      currency: "USD",
      rule: {},
      paidAt,
      dueAt: paidAt,
    })
    .returning();
  if (!commission) throw new Error("no commission");
  const entry = {
    workspaceId: co.workspaceId,
    livemode: false,
    affiliateId: co.affiliateId,
    commissionId: commission.id,
    currency: "USD",
  };
  await app()
    .deps.db.insert(ledgerEntries)
    .values({
      ...entry,
      kind: "earned",
      amount: input.amount,
      idempotencyKey: `earned:${commission.id}`,
    });
  if (input.refunded) {
    await app()
      .deps.db.insert(ledgerEntries)
      .values({
        ...entry,
        kind: "refund",
        amount: -input.refunded,
        idempotencyKey: `refund:${commission.id}`,
      });
  }
}

/**
 * November: two clicks from a newsletter (one became a paying customer),
 * one direct click, and a customer from a bare code. October: one click.
 */
async function withActivity() {
  const co = await company();
  const [news] = await addClick(co, {
    at: "2026-11-10T12:00:00Z",
    referrer: "https://www.News.example/issue/12?utm=x",
    url: "https://www.acme.example/pricing?via=ada-lovelace#top",
  });
  await addClick(co, {
    at: "2026-11-11T12:00:00Z",
    referrer: "https://news.example/",
    url: "https://acme.example/pricing",
  });
  await addClick(co, {
    at: "2026-11-12T12:00:00Z",
    url: "https://acme.example/",
  });
  if (!news) throw new Error("no click");
  const paying = await addCustomer(co, {
    at: "2026-11-10T12:05:00Z",
    clickId: news.id,
  });
  await addPayment(co, {
    referralId: paying.id,
    at: "2026-11-10T12:10:00Z",
    amount: 2000n,
    refunded: 500n,
  });
  await addCustomer(co, { at: "2026-11-20T09:00:00Z" });
  await addCustomer(co, { at: "2026-11-20T09:00:00Z", livemode: true });
  await addClick(co, { at: "2026-10-15T12:00:00Z" });
  return co;
}

/** Clicks, customers and payments at chosen times, for the report tests. */
export function reportFixtures(get: () => TestApp) {
  app = get;
  return { company, addClick, withActivity };
}

export type ReportCompany = Awaited<
  ReturnType<ReturnType<typeof reportFixtures>["company"]>
>;
