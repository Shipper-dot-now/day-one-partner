import { ledgerEntries } from "@dop/db";
import { z } from "@hono/zod-openapi";
import { CommissionTotalsJson } from "../commissions/json.ts";
import { PayableJson, PayoutBatchJson } from "../payouts/json.ts";
import { createWorkspace, signUp, type TestApp } from "./harness.ts";
import { asUser, newProgram, parsed } from "./programs.ts";

export const Payable = z.object({ payable: z.array(PayableJson) });
export const Batch = z.object({ batch: PayoutBatchJson });
export const Batches = z.object({ batches: z.array(PayoutBatchJson) });
export const Totals = z.object({ totals: z.array(CommissionTotalsJson) });

export const paypal = {
  method: "paypal",
  email: "ada@pay.test",
  accountName: "Ada Lovelace",
} as const;

/** A workspace with an auto-approve program and one promoter, Ada. */
export async function payoutCompany(t: TestApp) {
  const owner = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    owner,
    `ws-${crypto.randomUUID()}`,
  );
  const program = await parsed(
    await t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(owner, "POST", newProgram({ approval: "auto" })),
    ),
    z.object({ slug: z.string() }),
  );
  const ada = await signUp(
    t.app,
    `ada-${crypto.randomUUID()}@x.test`,
    "Ada Lovelace",
  );
  await t.app.request(
    `/v1/programs/${program.slug}/applications`,
    asUser(ada, "POST", {}),
  );
  const base = `/v1/workspaces/${workspaceId}`;
  const request = (path: string, method = "GET", body?: unknown) =>
    t.app.request(`${base}${path}`, asUser(owner, method, body));
  return { owner, ada, workspaceId, base, request };
}

export type PayoutCompany = Awaited<ReturnType<typeof payoutCompany>>;

export function setProfile(
  t: TestApp,
  cookie: string,
  profile: Record<string, unknown> = paypal,
) {
  return t.app.request("/v1/me/payout-profile", asUser(cookie, "PUT", profile));
}

export async function payable(c: PayoutCompany) {
  return (await parsed(await c.request("/payouts/payable"), Payable)).payable;
}

export async function totals(c: PayoutCompany) {
  return (await parsed(await c.request("/commissions/totals"), Totals)).totals;
}

export async function newBatch(c: PayoutCompany) {
  return (await parsed(await c.request("/payout-batches", "POST"), Batch))
    .batch;
}

/** A refund recorded against a commission, as the worker would. */
export async function refund(
  t: TestApp,
  commission: {
    id: string;
    workspaceId: string;
    affiliateId: string;
    currency: string;
  },
  amount: bigint,
) {
  await t.deps.db.insert(ledgerEntries).values({
    workspaceId: commission.workspaceId,
    livemode: false,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    kind: "refund",
    amount: -amount,
    currency: commission.currency,
    idempotencyKey: `refund:${crypto.randomUUID()}`,
  });
}
