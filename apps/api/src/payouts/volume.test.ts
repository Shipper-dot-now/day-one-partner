import { ledgerEntries, payouts, programs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import {
  createPayoutBatch,
  markPayoutsPaid,
  queuePayoutSentEmails,
} from "@dop/payouts";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { newBatch, payoutCompany } from "../test/payouts.ts";
import { exportPayoutBatch } from "./export.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

async function largeCompany(people: number, wise: number, profiles = people) {
  await resetDatabase(t.databaseUrl);
  const company = await payoutCompany(t);
  const { workspaceId } = company;
  const { db } = t.deps;
  const [program] = await db
    .select()
    .from(programs)
    .where(eq(programs.workspaceId, workspaceId));
  if (!program) throw new Error("Missing program");
  const scope = { workspaceId, userId: null, livemode: false, now: new Date() };
  await db.execute(sql`
    with people as (
      insert into "user" (id,name,email,updated_at)
      select 'payee'||n,'Partner '||n,'payee'||n||'@example.test',now() from generate_series(1,${people}::integer) n
      returning *
    ), profiles as (
      insert into company_payout_details (workspace_id,user_id,imported_method,imported_email,imported_account_name)
      select ${workspaceId},id,case when substring(id from 6)::integer <= ${wise} then 'wise' else 'paypal' end,email,name from people limit ${profiles}
    ), joined as (
      insert into affiliates (workspace_id,program_id,user_id,status)
      select ${workspaceId},${program.id},id,'approved' from people returning *
    )
    insert into ledger_entries (workspace_id,affiliate_id,livemode,kind,amount,currency,idempotency_key)
    select workspace_id,id,false,'opening_balance',100,cur,'opening:'||id||cur
    from joined cross join (values ('USD'),('EUR')) as currencies(cur)
    where cur = 'USD' or ${profiles === people}`);

  // Use current statistics after the bulk load, before Postgres autoanalyzes it.
  await db.execute(sql`analyze ledger_entries`);
  await db.execute(sql`analyze affiliates`);
  return { company, scope };
}

it("reserves and settles a large batch once with a separate file per currency", async () => {
  const { scope } = await largeCompany(4096, 0);
  const { db, boss } = t.deps;
  const batch = await createPayoutBatch(db, scope);
  if (!batch.ok) throw new Error(batch.reason);
  expect(await createPayoutBatch(db, scope)).toEqual({
    ok: false,
    reason: "nothing_to_pay",
  });
  const input = { ...scope, batchId: batch.batchId };
  for (const currency of ["USD", "EUR"]) {
    const result = await exportPayoutBatch(db, {
      ...input,
      format: "paypal",
      currency,
    });
    if (!result.ok) throw new Error(result.reason);
    expect(result.file.rows).toBe(4096);
    expect(new Set(result.file.body.trim().split("\r\n")).size).toBe(4096);
  }
  const settle = () =>
    markPayoutsPaid(db, { boss, webUrl: t.deps.urls.web }, input);
  expect(await settle()).toEqual({ ok: true, paid: 8192 });
  expect(await settle()).toEqual({ ok: true, paid: 0 });
  expect(
    await db
      .select({ rows: count() })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.kind, "payout")),
  ).toEqual([{ rows: 8192 }]);
}, 60000);

it.each([1000, 1001])(
  "applies the Wise file limit per currency with %i Wise recipients in a mixed batch",
  async (wise) => {
    const { company } = await largeCompany(3277, wise);
    const batch = await newBatch(company);
    expect(batch.payouts).toHaveLength(6554);
    const files = `/payout-batches/${batch.id}/files`;
    const file = (method: string, currency: string) =>
      company.request(`${files}/${method}?currency=${currency}`);
    const paypal = await file("paypal", "USD");
    expect(paypal.status).toBe(200);
    expect((await paypal.text()).trim().split("\r\n")).toHaveLength(
      3277 - wise,
    );
    const expected = wise === 1000 ? 200 : 422;
    expect((await file("wise", "USD")).status).toBe(expected);
    const removed = batch.payouts.find(
      (p) => p.method === "wise" && p.amount.currency === "USD",
    );
    if (!removed) throw new Error("Missing USD payout");
    expect(
      (await company.request(`/payouts/${removed.id}/cancel`, "POST")).status,
    ).toBe(204);
    const reduced = await file("wise", "USD");
    expect(reduced.status).toBe(200);
    expect((await reduced.text()).trim().split("\r\n")).toHaveLength(wise);
    expect((await file("wise", "EUR")).status).toBe(expected);
    expect((await newBatch(company)).payouts).toMatchObject([
      { method: "wise", amount: { currency: "USD", amount: "100" } },
    ]);
  },
  60000,
);

it("finds the ready payee among 65536 affiliates with balances", async () => {
  const { scope } = await largeCompany(65536, 0, 1);
  const { db } = t.deps;
  expect(await createPayoutBatch(db, scope)).toMatchObject({ ok: true });
  expect(await db.select().from(payouts)).toMatchObject([
    { method: "paypal", currency: "USD", amount: 100n },
  ]);
}, 90000);

it("looks up notification recipients for 65536 payouts without an oversized statement", async () => {
  const { scope } = await largeCompany(4096, 0);
  const { db } = t.deps;
  const batch = await createPayoutBatch(db, scope);
  if (!batch.ok) throw new Error(batch.reason);
  const people = await db
    .select()
    .from(payouts)
    .where(eq(payouts.currency, "USD"));
  const currencies = [
    "USD",
    "EUR",
    "GBP",
    "CAD",
    "AUD",
    "CHF",
    "NZD",
    "SGD",
    "MXN",
    "BRL",
    "DKK",
    "NOK",
    "PLN",
    "SEK",
    "CZK",
    "HKD",
  ];
  const paid = currencies.flatMap((currency) =>
    people.map((p) => ({ ...p, currency })),
  );
  expect(paid).toHaveLength(65536);
  let queued = 0;
  const boss = { ...t.deps.boss, send: async () => String(++queued) };
  await db.transaction((tx) =>
    queuePayoutSentEmails(
      tx,
      { boss, webUrl: t.deps.urls.web },
      { ...scope, paid },
    ),
  );
  expect(queued).toBe(65536);
}, 60000);
