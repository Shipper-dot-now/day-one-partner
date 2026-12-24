import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { type NormalizeInput, normalizeExport } from "./normalize.ts";

const base: z.infer<typeof NormalizeInput> = {
  source: "rewardful",
  kind: "promoters",
  format: "csv",
  content: "",
  mapping: {},
};
const csv = (row: Record<string, string>) =>
  [
    Object.keys(row).join(","),
    Object.values(row)
      .map((value) => `"${value.replaceAll('"', '""')}"`)
      .join(","),
  ].join("\n");
const promoter = {
  id: "p1",
  email: "ada@example.test",
  first_name: "Ada",
  last_name: "Lovelace",
  default_campaign: "Partners",
  default_campaign_state: "accepted",
  default_referral_link: "https://company.example/?deal=Ada",
  all_referral_links: JSON.stringify([
    {
      campaign: "Partners",
      name: "Default",
      url: "https://company.example/?deal=Ada",
    },
    {
      campaign: "Partners",
      name: "Signup",
      url: "https://app.company.example/register?deal=Ada&fp_sid=launch",
    },
  ]),
};
describe("native exports observed in Rewardful and FirstPromoter", () => {
  it("reads Rewardful title-case headers and comma-separated tokens and URLs", () => {
    const result = normalizeExport({
      ...base,
      content: csv({
        ID: "a1",
        State: "active",
        "First Name": "Ada",
        "Last Name": "Lovelace",
        Email: "ada@example.test",
        Tokens: "Ada, ada-launch",
        Links:
          "https://company.example/?via=Ada, https://company.example/pricing?via=ada-launch",
      }),
    });
    expect(result.promoters[0]).toMatchObject({
      id: "a1",
      name: "Ada Lovelace",
      status: "approved",
      codes: ["ada", "ada-launch"],
      links: [
        "https://company.example/?via=Ada",
        "https://company.example/pricing?via=ada-launch",
      ],
    });
  });
  it("reads FirstPromoter JSON link cells and its custom deal parameter", () => {
    const result = normalizeExport({
      ...base,
      source: "firstpromoter",
      content: csv(promoter),
    });
    expect(result.promoters[0]).toMatchObject({
      id: "p1",
      codes: ["ada"],
      status: "approved",
      links: [
        "https://company.example/?deal=Ada",
        "https://app.company.example/register?deal=Ada&fp_sid=launch",
      ],
    });
  });
  it("uses the default campaign parameter while preserving other ref values on additional links", () => {
    const extra =
      "https://company.example/pricing?ref=unrelated&deal=Ada&gclid=campaign";
    const result = normalizeExport({
      ...base,
      source: "firstpromoter",
      content: csv({
        ...promoter,
        all_referral_links: JSON.stringify([
          { campaign: "Partners", url: extra },
        ]),
      }),
    });
    expect(result.promoters[0]?.codes).toEqual(["ada"]);
    expect(result.promoters[0]?.links).toContain(extra);
  });
  it.each(["a", "-ada", "_ada"])(
    "preserves registered legacy token %s",
    (code) => {
      const result = normalizeExport({
        ...base,
        source: "firstpromoter",
        content: csv({
          ...promoter,
          default_referral_link: `https://company.example/?deal=${code}`,
          all_referral_links: "[]",
        }),
      });
      expect(result.promoters[0]?.codes).toEqual([code]);
    },
  );
  it("uses the existing email as display name when the source has no name", () => {
    const result = normalizeExport({
      ...base,
      source: "firstpromoter",
      content: csv({ ...promoter, first_name: "", last_name: "" }),
    });
    expect(result.promoters[0]?.name).toBe(promoter.email);
  });
  it("preserves more than twenty source links without changing their destinations", () => {
    const urls = Array.from({ length: 30 }, (_, i) => ({
      campaign: "Partners",
      url: `https://company.example/?deal=ada&fp_sid=${i}`,
    }));
    const result = normalizeExport({
      ...base,
      source: "firstpromoter",
      content: csv({ ...promoter, all_referral_links: JSON.stringify(urls) }),
    });
    expect(result.promoters[0]?.links).toHaveLength(31);
  });
  it.each([
    {
      all_referral_links:
        '[{"campaign":"Other","url":"https://company.example/?deal=ada"}]',
    },
    { default_referral_link: "https://company.example/?deal=ada&ref=other" },
    { default_referral_link: "https://company.example/?clickId=ada" },
    { default_referral_link: "https://company.example/?deal=ada.invalid" },
  ])("blocks ambiguous ownership and unsupported codes", (changes) => {
    expect(() =>
      normalizeExport({
        ...base,
        source: "firstpromoter",
        content: csv({ ...promoter, ...changes }),
      }),
    ).toThrow();
  });
  it("accepts exports beyond the former 500-record cap", () => {
    const content = `id,email,name,status,codes\n${Array.from({ length: 993 }, (_, i) => `${i},partner-${i}@example.test,Partner ${i},approved,partner-${i}`).join("\n")}`;
    const result = normalizeExport({ ...base, content });
    expect(result.promoters).toHaveLength(993);
  });
  it("maps a literal dotted CSV header", () => {
    const result = normalizeExport({
      ...base,
      source: "firstpromoter",
      content: csv({ ...promoter, "contact.email": promoter.email, email: "" }),
      mapping: { email: "contact.email" },
    });
    expect(result.promoters[0]?.email).toBe(promoter.email);
  });
  it("refuses FirstPromoter application UIDs and missing commission history", () => {
    expect(() =>
      normalizeExport({
        ...base,
        source: "firstpromoter",
        kind: "customers",
        content: csv({
          id: "r1",
          uid: "100042",
          promoter_email: promoter.email,
          state: "active",
          created_at: "2026-01-01T00:00:00Z",
          customer_since: "2026-01-02T00:00:00Z",
        }),
      }),
    ).toThrow("history must be supplied");
  });
  it("does not turn a source decimal balance into integer minor units", () => {
    expect(() =>
      normalizeExport({
        ...base,
        source: "firstpromoter",
        kind: "balances",
        content: csv({ id: "b1", promoter_id: "p1", balance: "123.45" }),
        mapping: { amount: "balance" },
      }),
    ).toThrow();
  });
  it("reads explicit UTC source dates and requires a Stripe ID even when a FirstPromoter UID looks like one", () => {
    const customer = {
      id: "r1",
      promoter_id: "p1",
      uid: "cus_wrong",
      created_at: "2025-01-01 12:30:00 UTC",
      first_paid_at: "",
      commissioned_payments: "0",
    };
    const read = (row: Record<string, string>) =>
      normalizeExport({
        ...base,
        source: "firstpromoter",
        kind: "customers",
        content: csv(row),
      });
    expect(() => read(customer)).toThrow("stripeCustomerId");
    const result = read({ ...customer, stripe_customer_id: "cus_verified" });
    expect(result.customers[0]).toMatchObject({
      stripeCustomerId: "cus_verified",
      referredAt: "2025-01-01T12:30:00Z",
      firstPaidAt: null,
      commissionedPayments: 0,
    });
  });
  it("does not guess a timezone for a source customer date", () => {
    expect(() =>
      normalizeExport({
        ...base,
        source: "firstpromoter",
        kind: "customers",
        content: csv({
          id: "r1",
          promoter_id: "p1",
          stripe_customer_id: "cus_verified",
          created_at: "2025-01-01 12:30:00",
          first_paid_at: "",
          commissioned_payments: "0",
        }),
      }),
    ).toThrow("referredAt");
  });
});
