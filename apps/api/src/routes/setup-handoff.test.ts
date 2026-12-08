import {
  affiliates,
  clicks,
  programs,
  providerEvents,
  referralCodes,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { type PayoutCompany, payoutCompany } from "../test/payouts.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** `n` referral clicks on the company's one affiliate. */
async function clicked(c: PayoutCompany, n: number) {
  const { db } = t.deps;
  const [program] = await db
    .select()
    .from(programs)
    .where(eq(programs.workspaceId, c.workspaceId));
  const [affiliate] = await db
    .select()
    .from(affiliates)
    .where(eq(affiliates.workspaceId, c.workspaceId));
  if (!program || !affiliate) throw new Error("no program or affiliate");
  const [code] = await db
    .insert(referralCodes)
    .values({
      workspaceId: c.workspaceId,
      affiliateId: affiliate.id,
      code: "ada",
    })
    .onConflictDoNothing()
    .returning();
  const codeId =
    code?.id ??
    (
      await db.select().from(referralCodes).where(eq(referralCodes.code, "ada"))
    )[0]?.id ??
    "";
  await db.insert(clicks).values(
    Array.from({ length: n }, () => ({
      workspaceId: c.workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      referralCodeId: codeId,
    })),
  );
  return { program, affiliate };
}

async function handoff(c: PayoutCompany) {
  const res = await c.request("/setup-check");
  const body = (await res.json()) as {
    checks: { id: string; status: string; title: string; detail: string }[];
  };
  return body.checks.find((check) => check.id === "referral_handoff");
}

describe("whether referred visitors become credited customers", () => {
  it("names the old platform's referral the checkout still passes", async () => {
    const c = await payoutCompany(t);
    await clicked(c, 3);
    await t.deps.db.insert(providerEvents).values({
      provider: "stripe",
      providerEventId: `evt_${crypto.randomUUID()}`,
      providerAccountId: "acct_1",
      workspaceId: c.workspaceId,
      livemode: false,
      type: "checkout.session.completed",
      payload: {
        type: "checkout.session.completed",
        data: { object: { metadata: { fprom_ref: "", plan: "pro" } } },
      },
    });
    expect(await handoff(c)).toMatchObject({
      status: "warn",
      title: "Your checkout still passes your old platform's referral",
    });
    expect((await handoff(c))?.detail).toContain("fprom_ref (FirstPromoter)");
  });

  it("warns after plenty of clicks credit nobody, and passes once one does", async () => {
    const c = await payoutCompany(t);
    const { program, affiliate } = await clicked(c, 25);
    expect(await handoff(c)).toMatchObject({
      status: "warn",
      title: "No referred customer credited yet",
    });

    await t.deps.db.insert(referrals).values({
      workspaceId: c.workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      livemode: false,
      stripeCustomerId: "cus_referred",
      source: "checkout",
    });
    expect(await handoff(c)).toMatchObject({
      status: "pass",
      title: "Referred customers are credited",
    });
  });

  it("says nothing before anyone has clicked", async () => {
    const c = await payoutCompany(t);
    expect(await handoff(c)).toBeUndefined();
  });
});
