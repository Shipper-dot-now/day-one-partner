import { describe, expect, it } from "vitest";
import { dubAdapter } from "./provider-dub.ts";
import { toltAdapter } from "./provider-tolt.ts";
import { sourceRequest } from "./transport.ts";
import type { SourceAdapter, SourceRecord } from "./types.ts";

// Shaped like each platform's documented responses.

function read(adapter: SourceAdapter, resource: string, body: unknown) {
  return adapter.readPage({
    task: { resource, cursor: null },
    request: () => Promise.resolve({ body, headers: new Headers() }),
  });
}

const toltPage = (
  data: object[],
  more = false,
  cursor: string | null = null,
) => ({
  data,
  has_more: more,
  next_cursor: cursor,
});

describe("Tolt commissions", () => {
  const commission = (overrides: Record<string, unknown>) => ({
    id: "comm_1",
    amount: "1470",
    currency: "usd",
    status: "approved",
    partner_id: "part_1",
    customer_id: "cust_1",
    program_id: "prg_1",
    transaction_id: "txn_1",
    payout_id: null,
    created_at: "2026-10-01T00:00:00Z",
    scheduled_approval_date: null,
    ...overrides,
  });
  const status = async (overrides: Record<string, unknown>) =>
    (await read(toltAdapter, "commissions", toltPage([commission(overrides)])))
      .records[0] as Extract<SourceRecord, { kind: "commission" }>;

  it.each([
    [{ status: "approved" }, "payable"],
    [{ status: "pending" }, "held"],
    [{ status: "rejected" }, "excluded"],
    [{ status: "refunded", amount: "0" }, "excluded"],
    [{ status: "paid", payout_id: "pay_1" }, "paid"],
  ])("maps %j to %s", async (overrides, expected) => {
    expect((await status(overrides)).status).toBe(expected);
  });

  it("holds back an unpaid commission already in a payout run", async () => {
    const record = await status({ status: "approved", payout_id: "pay_1" });
    expect(record.status).toBe("unknown");
    expect(record.issues[0]).toContain("hasn't been paid");
  });

  it("keeps a clawback's negative amount, to net against what's owed", async () => {
    const record = await status({ amount: "-1470" });
    expect(record).toMatchObject({ amount: "-1470", status: "payable" });
  });
});

describe("Tolt links", () => {
  const link = (overrides: Record<string, unknown>) => ({
    id: "lnk_1",
    value: "sam",
    param: "ref",
    status: "active",
    partner_id: "part_1",
    program_id: "prg_1",
    campaign_id: null,
    ...overrides,
  });

  it("drops a disabled link instead of bringing it back to life", async () => {
    const page = await read(
      toltAdapter,
      "links",
      toltPage([link({ status: "inactive" })]),
    );
    expect(page.records).toEqual([]);
  });

  it("flags a parameter the tracking script doesn't read", async () => {
    const ok = await read(toltAdapter, "links", toltPage([link({})]));
    expect(ok.records[0]?.issues).toEqual([]);
    const custom = await read(
      toltAdapter,
      "links",
      toltPage([link({ param: "partner" })]),
    );
    expect(custom.records[0]?.issues[0]).toContain("?partner=");
  });
});

describe("Tolt paging", () => {
  it("fails rather than stop early when more records have no cursor", async () => {
    await expect(
      read(toltAdapter, "partners", toltPage([], true, null)),
    ).rejects.toThrow("no cursor");
  });

  it("reads each customer's link once, however many share it", async () => {
    const customer = (id: string, link: string) => ({
      id,
      customer_id: null,
      email: null,
      name: null,
      status: "active",
      partner_id: "part_1",
      program_id: "prg_1",
      link_id: link,
      created_at: "2026-10-01T00:00:00Z",
    });
    const page = await read(
      toltAdapter,
      "customers",
      toltPage([customer("c1", "lnk_1"), customer("c2", "lnk_1")]),
    );
    expect(page.tasks).toEqual([
      { resource: "link", parentId: "lnk_1", cursor: null },
    ]);
  });
});

describe("Dub", () => {
  const partner = (overrides: Record<string, unknown>) => ({
    id: "pe_1",
    partnerId: "pn_1",
    programId: "prog_1",
    email: "sam@example.com",
    name: "Sam",
    status: "approved",
    groupId: "grp_1",
    saleRewardId: "rw_sale",
    links: [
      {
        id: "link_1",
        key: "SamRivera",
        shortLink: "https://go.acme.com/SamRivera",
        url: "https://acme.com",
      },
    ],
    ...overrides,
  });

  it("keeps a mixed-case key as a lowercase code, and records the reward group", async () => {
    const page = await read(dubAdapter, "partners", [partner({})]);
    expect(page.records).toContainEqual(
      expect.objectContaining({ kind: "link", code: "samrivera" }),
    );
    expect(page.records).toContainEqual(
      expect.objectContaining({
        kind: "configuration",
        id: "rewards:pn_1",
        original: { partner_id: "pn_1", group: "grp_1|rw_sale||||" },
      }),
    );
  });

  const commission = (overrides: Record<string, unknown>) => ({
    id: "cm_1",
    type: "sale",
    earnings: 3000,
    currency: "usd",
    status: "pending",
    invoiceId: "in_1",
    paidAt: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    partner: { id: "pn_1", groupId: "grp_1" },
    ...overrides,
  });

  it("keeps when a paid commission was paid, and a clawback's negative amount", async () => {
    const page = await read(dubAdapter, "commissions", [
      commission({ status: "paid", paidAt: "2026-10-20T00:00:00.000Z" }),
      commission({ id: "cm_2", earnings: -1000 }),
    ]);
    expect(page.records).toEqual([
      expect.objectContaining({
        status: "paid",
        paidAt: "2026-10-20T00:00:00.000Z",
      }),
      expect.objectContaining({ amount: "-1000", status: "held" }),
    ]);
  });

  it("holds back a commission Dub has put in a payout", async () => {
    const page = await read(dubAdapter, "commissions", [
      commission({ status: "processed" }),
    ]);
    expect(page.records[0]).toMatchObject({ status: "unknown" });
  });
});

describe("discount codes and payout details", () => {
  it("keeps a Tolt partner's active code, not a group's or an inactive one", async () => {
    const code = (overrides: Record<string, unknown>) => ({
      id: "promo_1",
      code: "SAM20",
      active: true,
      entity_type: "partner",
      partner_id: "part_1",
      ...overrides,
    });
    const page = await read(
      toltAdapter,
      "promotion-codes",
      toltPage([
        code({}),
        code({ id: "promo_2", code: "OFF", active: false }),
        code({
          id: "promo_3",
          code: "GROUP",
          entity_type: "group",
          partner_id: null,
        }),
      ]),
    );
    expect(page.records).toEqual([
      expect.objectContaining({
        id: "discount:part_1:SAM20",
        original: { promoter_id: "part_1", code: "SAM20" },
      }),
    ]);
  });

  it("keeps a Dub partner's enabled code and their PayPal email", async () => {
    const codes = await read(dubAdapter, "discount-codes", [
      { id: "dcode_1", code: "SAM10", partnerId: "pn_1", disabledAt: null },
      {
        id: "dcode_2",
        code: "OLD",
        partnerId: "pn_1",
        disabledAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
    expect(codes.records.map((r) => r.id)).toEqual(["discount:pn_1:SAM10"]);

    const partners = await read(dubAdapter, "partners", [
      {
        id: "pe_1",
        partnerId: "pn_1",
        programId: "prog_1",
        email: "sam@example.com",
        name: "Sam",
        status: "approved",
        defaultPayoutMethod: "paypal",
        paypalEmail: "sam@pay.example",
      },
    ]);
    expect(partners.records).toContainEqual(
      expect.objectContaining({
        kind: "promoter",
        promoter: expect.objectContaining({
          payout: { method: "paypal", email: "sam@pay.example" },
        }),
      }),
    );
  });
});

describe("Tolt links", () => {
  it("reads nothing for a link deleted since a customer pointed to it", async () => {
    const request = sourceRequest({
      source: "tolt",
      credentials: { apiKey: "key" },
      signal: new AbortController().signal,
      fetch: () => Promise.resolve(Response.json({}, { status: 404 })),
    });
    expect(
      await toltAdapter.readPage({
        task: { resource: "link", parentId: "deleted-link", cursor: null },
        request,
      }),
    ).toEqual({ records: [], next: null });
  });
});
