import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
import { z } from "@hono/zod-openapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MigrationSummary } from "../migrations/json.ts";
import { PayoutProfileJson } from "../payouts/json.ts";
import { ProgramJson } from "../programs/json.ts";
import { seedCommission } from "../test/commissions.ts";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  verifyEmail,
} from "../test/harness.ts";
import { Batch, Payable, paypal, setProfile } from "../test/payouts.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

const ADA = "ada@connector.example";
const ATTACKER = "attacker@evil.example";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A company with one auto-approving program and no affiliates yet. */
async function company() {
  const id = crypto.randomUUID();
  const owner = await signUp(t.app, `owner-${id}@x.test`);
  const workspaceId = await createWorkspace(t.app, owner, `ws-${id}`);
  const request = (path: string, method = "GET", body?: unknown) =>
    t.app.request(
      `/v1/workspaces/${workspaceId}${path}`,
      asUser(owner, method, body),
    );
  const program = await parsed(
    request("/programs", "POST", newProgram({ approval: "auto" })),
    ProgramJson,
  );
  return { owner, workspaceId, request, program };
}
type Company = Awaited<ReturnType<typeof company>>;

/** The company's server names a customer's email, as anyone could. */
async function enrol(c: Company, email = ADA) {
  const response = await c.request(
    `/programs/${c.program.id}/affiliates`,
    "POST",
    { externalId: "customer-1", email, name: "Ada" },
  );
  expect(response.status).toBe(200);
}

const owe = (workspaceId: string) =>
  seedCommission(t, { workspaceId, amount: 90_000n, paidDaysAgo: 40 });

const payableOf = async (c: Pick<Company, "request">) =>
  (await parsed(c.request("/payouts/payable"), Payable)).payable;

/** A company importing Ada from Rewardful, which says where she's paid. */
async function importAda(paypalEmail: string) {
  const ctx = await connectorContext(t);
  const source = rewardfulSource({ paypalEmail });
  await driveConnector(t, ctx.id, source);
  await confirmAttribution(t, ctx, source);
  const switched = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(switched.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  const request = (path: string, method = "GET", body?: unknown) =>
    t.app.request(
      `/v1/workspaces/${ctx.workspaceId}${path}`,
      asUser(ctx.cookie, method, body),
    );
  return { ...ctx, request };
}

/** Imports an email with a made-up balance, no connector needed. */
async function importBalance(c: Company, email: string) {
  const data = {
    source: "rewardful",
    sourceAccount: "made-up",
    programId: c.program.id,
    livemode: false,
    cutoverAt: "2026-01-01T00:00:00.000Z",
    promoters: [
      {
        id: "a1",
        email,
        name: "Typed by B",
        status: "approved",
        codes: ["ada"],
        links: [],
      },
    ],
    customers: [],
    balances: [{ id: "b1", promoterId: "a1", amount: "100", currency: "USD" }],
  };
  const { fingerprint } = await parsed(
    c.request("/migrations", "POST", { data, preview: true }),
    MigrationSummary,
  );
  const imported = await c.request("/migrations", "POST", {
    data,
    preview: false,
    fingerprint,
  });
  expect(imported.status).toBe(200);
}

const Companies = z.object({
  companies: z.array(
    z.object({
      workspaceId: z.string(),
      companyName: z.string(),
      shared: z.boolean(),
      imported: z.union([PayoutProfileJson, z.null()]),
    }),
  ),
});
const companiesOf = async (cookie: string) =>
  (
    await parsed(
      t.app.request("/v1/me/payout-companies", asUser(cookie, "GET")),
      Companies,
    )
  ).companies;
const share = (cookie: string, workspaceId: string) =>
  t.app.request(
    `/v1/me/payout-companies/${workspaceId}/share`,
    asUser(cookie, "POST"),
  );

describe("payout details one company imported", () => {
  it("never decide where another company's payout goes", async () => {
    await importAda(ATTACKER);
    const a = await company();
    await enrol(a);
    await owe(a.workspaceId);

    expect(await payableOf(a)).toMatchObject([{ profile: null }]);
    const refused = await a.request("/payout-batches", "POST");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "nothing_to_pay" });
  });

  it("aren't in the other company's payout file once Ada says where to pay her", async () => {
    await importAda(ATTACKER);
    const a = await company();
    const ada = await claimAccount();
    await t.app.request(
      `/v1/programs/${a.program.slug}/applications`,
      asUser(ada, "POST", {}),
    );
    await owe(a.workspaceId);
    expect(await payableOf(a)).toMatchObject([{ profile: null }]);
    await setWithCode(ada);
    const { batch } = await parsed(a.request("/payout-batches", "POST"), Batch);
    const file = await a.request(
      `/payout-batches/${batch.id}/files/paypal?currency=USD`,
    );
    const text = await file.text();
    expect(text).toContain("ada@pay.test,900.00,USD");
    expect(text).not.toContain(ATTACKER);
  });

  it("pay the company that imported them, until Ada shares her own", async () => {
    const b = await importAda("ada@old.example");
    const old = { method: "paypal", email: "ada@old.example" };
    expect(await payableOf(b)).toMatchObject([{ profile: old }]);

    const ada = await claimAccount();
    expect(await companiesOf(ada)).toMatchObject([
      { workspaceId: b.workspaceId, shared: false, imported: old },
    ]);
    // Not hers: she never entered it.
    const mine = await t.app.request(
      "/v1/me/payout-profile",
      asUser(ada, "GET"),
    );
    expect(await mine.json()).toEqual({ profile: null });
    await setWithCode(ada);
    expect(await payableOf(b)).toMatchObject([{ profile: old }]);
    expect((await share(ada, b.workspaceId)).status).toBe(204);
    expect(await payableOf(b)).toMatchObject([{ profile: paypal }]);
  });

  it("are changed only with the emailed code, even the first time", async () => {
    await importAda("ada@old.example");
    const ada = await claimAccount();
    const saved = await setProfile(t, ada);
    expect(await saved.json()).toEqual({ profile: null, pending: paypal });
  });
});

describe("payout details an affiliate entered", () => {
  /** Ada, paid by company A, whose email company B knows. */
  async function adaAtA() {
    const a = await company();
    const ada = await signUp(t.app, ADA, "Ada Lovelace");
    await t.app.request(
      `/v1/programs/${a.program.slug}/applications`,
      asUser(ada, "POST", {}),
    );
    await owe(a.workspaceId);
    await setProfile(t, ada);
    return { a, ada };
  }

  it("aren't shown to a company that only imported their email", async () => {
    const { a, ada } = await adaAtA();
    const b = await company();
    await importBalance(b, ADA);

    const seen = await (await b.request("/payouts/payable")).text();
    expect(JSON.parse(seen)).toMatchObject({ payable: [{ profile: null }] });
    expect(seen).not.toContain("ada@pay.test");
    const batch = await b.request("/payout-batches", "POST");
    expect(batch.status).toBe(409);
    // The company she joined still pays her there.
    expect(await payableOf(a)).toMatchObject([{ profile: paypal }]);

    // Her yes, and only hers, lets B see them.
    expect((await share(b.owner, b.workspaceId)).status).toBe(404);
    expect((await share(ada, b.workspaceId)).status).toBe(204);
    expect(await payableOf(b)).toMatchObject([{ profile: paypal }]);
  });

  it("aren't shown to a company whose app named their email, until they accept", async () => {
    const { ada } = await adaAtA();
    const b = await company();
    await enrol(b);
    await owe(b.workspaceId);
    expect(await payableOf(b)).toMatchObject([{ profile: null }]);

    // Not in the list to share with: the invitation asks first.
    expect(await companiesOf(ada)).toHaveLength(1);
    const { invitations } = await parsed(
      t.app.request("/v1/me/embed-invitations", asUser(ada, "GET")),
      z.object({ invitations: z.array(z.object({ affiliateId: z.string() })) }),
    );
    await t.app.request(
      `/v1/me/embed-invitations/${invitations[0]?.affiliateId}/accept`,
      asUser(ada, "POST"),
    );
    expect(await payableOf(b)).toMatchObject([{ profile: paypal }]);
  });

  it("aren't shown to a company that created the account, either", async () => {
    const b = await company();
    await enrol(b);
    await owe(b.workspaceId);
    const ada = await claimAccount();
    await setProfile(t, ada);
    expect(await payableOf(b)).toMatchObject([{ profile: null }]);
  });

  it("can't be guessed through the same-account warning", async () => {
    await adaAtA();
    const b = await company();
    await importBalance(b, ADA);
    const sock = await signUp(t.app, "sock@evil.example", "Sock");
    await t.app.request(
      `/v1/programs/${b.program.slug}/applications`,
      asUser(sock, "POST", {}),
    );
    await setProfile(t, sock);
    expect(await payableOf(b)).toMatchObject([{ sharesAccountWith: null }]);
  });

  it("follow them when they join another company themselves", async () => {
    const { ada } = await adaAtA();
    const b = await company();
    await importBalance(b, ADA);
    await t.app.request(
      `/v1/programs/${b.program.slug}/applications`,
      asUser(ada, "POST", {}),
    );
    expect(await payableOf(b)).toMatchObject([{ profile: paypal }]);
  });
});

/** Ada proves her email on an account a company made for her. */
const claimAccount = () => verifyEmail(t.app, ADA);

/** Saves Ada's details and enters the code emailed to confirm them. */
async function setWithCode(cookie: string) {
  await setProfile(t, cookie);
  const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
  const code = queued.flatMap(({ data: { template } }) =>
    template.kind === "payout-details-code" ? [template.code] : [],
  );
  const confirmed = await t.app.request(
    "/v1/me/payout-profile/confirm",
    asUser(cookie, "POST", { code: code.at(-1) }),
  );
  expect(confirmed.status).toBe(200);
}
