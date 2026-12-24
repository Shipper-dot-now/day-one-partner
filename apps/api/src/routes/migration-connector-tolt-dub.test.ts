import { migrationConnectorRecords, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { backgroundContext } from "../test/background-migrations.ts";
import { driveConnector, status } from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// Small Tolt and Dub accounts, shaped like their documented responses.

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function connect(source: "tolt" | "dub") {
  const ctx = await backgroundContext(t, source);
  await t.deps.db.insert(stripeConnections).values({
    workspaceId: ctx.workspaceId,
    stripeAccountId: "acct_connector",
    livemode: false,
    method: "restricted_key",
    apiKeyCiphertext: t.cipher.encrypt("rk_test_connector"),
  });
  const id = crypto.randomUUID();
  const response = await t.app.request(
    `${ctx.base}/connectors`,
    asUser(ctx.cookie, "POST", { id, source, apiKey: `${source}-test-key` }),
  );
  expect(response.status).toBe(202);
  return { ...ctx, id };
}

/** Answers each resource with its rows, in one page. */
function account(
  pages: Record<string, object[]>,
  wrap: (rows: object[]) => unknown,
): typeof fetch {
  return (input) => {
    const resource = new URL(String(input)).pathname.split("/").at(-1) ?? "";
    return Promise.resolve(Response.json(wrap(pages[resource] ?? [])));
  };
}

it("copies a documented Tolt flow, sending links to the program's website", async () => {
  const ctx = await connect("tolt");
  const tolt = account(
    {
      programs: [
        {
          id: "prg_1",
          name: "Acme",
          website_url: "https://acme.example",
          cookie_duration: 60,
        },
      ],
      groups: [
        {
          id: "grp_1",
          name: "Partners",
          program_id: "prg_1",
          website_url: null,
        },
      ],
      flows: [
        {
          id: "flw_1",
          event: "transaction_created",
          action_type: "generate_commission",
          action: { type: "percentage", value: 20 },
          conditions: null,
          program_id: "prg_1",
          group_id: "grp_1",
          campaign_id: null,
          active: true,
          partner_overrides: [],
          link_overrides: [],
          options: {
            auto_approval: { type: "delay", delay_days: 30 },
            product_limits: {
              enabled: false,
              default_limit: 1,
              product_id_overrides: [],
            },
            prorate_yearly_subscription: { enabled: false, period: "none" },
          },
        },
      ],
    },
    (data) => ({ data, has_more: false, next_cursor: null }),
  );
  await driveConnector(t, ctx.id, tolt);
  const [program] = (await status(t, ctx)).programs;
  expect(program).toMatchObject({
    issues: [],
    rule: expect.objectContaining({
      basisPoints: 2000,
      duration: "lifetime",
      holdDays: 30,
      cookieDays: 60,
    }),
  });
  const [stored] = await t.deps.db
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(eq(migrationConnectorRecords.externalId, "grp_1"));
  expect(stored?.data).toMatchObject({ websiteUrl: "https://acme.example" });
});

it("gives a Tolt group's links and commissions its program's website and currency", async () => {
  const ctx = await connect("tolt");
  const tolt = account(
    {
      programs: [
        {
          id: "prg_1",
          name: "Acme",
          website_url: "https://acme.example",
          currency_code: "USD",
          cookie_duration: 30,
        },
      ],
      groups: [
        { id: "grp_1", name: "Users", program_id: "prg_1", website_url: null },
      ],
      partners: [
        {
          id: "part_1",
          email: "sam@partner.example",
          first_name: "Sam",
          last_name: null,
          status: "active",
          group_id: "grp_1",
          program_id: "prg_1",
        },
      ],
      links: [
        {
          id: "lnk_1",
          value: "sam",
          param: "ref",
          status: "active",
          partner_id: "part_1",
          program_id: "prg_1",
          campaign_id: null,
        },
      ],
      // Tolt sends commissions without a currency.
      commissions: [
        {
          id: "comm_1",
          amount: "1450",
          currency: null,
          status: "approved",
          partner_id: "part_1",
          customer_id: null,
          program_id: "prg_1",
          transaction_id: "txn_1",
          payout_id: null,
          created_at: "2026-10-01T00:00:00Z",
          scheduled_approval_date: null,
        },
      ],
    },
    (data) => ({ data, has_more: false, next_cursor: null }),
  );
  await driveConnector(t, ctx.id, tolt);
  const stored = async (externalId: string) => {
    const [row] = await t.deps.db
      .select({
        data: migrationConnectorRecords.data,
        issues: migrationConnectorRecords.issues,
      })
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, ctx.id),
          eq(migrationConnectorRecords.externalId, externalId),
        ),
      );
    return row;
  };
  expect(await stored("lnk_1")).toMatchObject({
    data: { url: "https://acme.example/?ref=sam", programId: "grp_1" },
    issues: [],
  });
  expect(await stored("comm_1")).toMatchObject({
    data: { currency: "USD", status: "payable", amount: "1450" },
    issues: [],
  });
});

it("holds back Dub partners outside the program's largest reward group", async () => {
  const ctx = await connect("dub");
  const partner = (n: number, groupId: string) => ({
    id: `pe_${n}`,
    partnerId: `pn_${n}`,
    programId: "prog_1",
    email: `partner-${n}@dub.example`,
    name: `Partner ${n}`,
    status: "approved",
    groupId,
    links: [],
  });
  await driveConnector(
    t,
    ctx.id,
    account(
      {
        partners: [
          partner(1, "grp_main"),
          partner(2, "grp_main"),
          partner(3, "grp_main"),
          partner(4, "grp_vip"),
        ],
      },
      (rows) => rows,
    ),
  );
  const [program] = (await status(t, ctx)).programs;
  expect(program?.issues.join(" ")).toContain("2 Dub reward groups");
  const issuesOf = async (id: string) => {
    const [row] = await t.deps.db
      .select({ issues: migrationConnectorRecords.issues })
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.kind, "promoter"),
          eq(migrationConnectorRecords.externalId, id),
        ),
      );
    return row?.issues ?? [];
  };
  expect((await issuesOf("pn_4")).join(" ")).toContain(
    "different Dub reward group",
  );
  expect(await issuesOf("pn_1")).toEqual([]);
});

it.each([
  ["partner", "via=bea&partner=carol&partner=bea"],
  ["campaign[key]", "campaign%5Bkey%5D=bea&via=bea&via=carol"],
  ["ref", "via=bea&deal=carol"],
])(
  "removes stale codes when assembling a Tolt %s link",
  async (param, query) => {
    const ctx = await connect("tolt");
    const website = `https://acme.example/plans?${query}&utm_source=launch#pricing`;
    const program = { id: "p", name: "Acme", website_url: website };
    await driveConnector(
      t,
      ctx.id,
      account(
        {
          programs: [program],
          groups: [
            { id: "g", name: "Partners", program_id: "p", website_url: null },
          ],
          partners: [
            {
              id: "ada",
              email: "ada@partner.example",
              first_name: "Ada",
              last_name: null,
              status: "active",
              group_id: "g",
              program_id: "p",
            },
          ],
          links: [
            {
              id: "lnk",
              value: "ada",
              param,
              status: "active",
              partner_id: "ada",
              program_id: "p",
              campaign_id: null,
            },
          ],
        },
        (data) => ({ data, has_more: false, next_cursor: null }),
      ),
    );
    const [stored] = await t.deps.db
      .select()
      .from(migrationConnectorRecords)
      .where(eq(migrationConnectorRecords.externalId, "lnk"));
    if (stored?.data.kind !== "link") throw new Error("Missing Tolt link");
    const url = new URL(stored.data.url);
    expect(url.searchParams.size).toBe(2);
    expect(url.searchParams.getAll(param)).toEqual(["ada"]);
    expect(url.searchParams.get("utm_source")).toBe("launch");
    expect(url.hash).toBe("#pricing");
    expect(url.pathname).toBe("/plans");
  },
);
