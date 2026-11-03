/** Fixed source API responses for the isolated migration worker; no live accounts. */
export function connectorSource(input: Parameters<typeof fetch>[0]) {
  const url = new URL(String(input));
  const resource = url.pathname.split("/").at(-1);
  const pages: Record<string, object[]> = {
    campaigns: [
      {
        id: "source-main",
        name: "Original affiliate program",
        url: "https://merchant.example",
        reward_type: "percent",
        commission_percent: 30,
        max_commissions: null,
        max_commission_period_months: null,
        days_before_referrals_expire: 60,
        days_until_commissions_are_due: 30,
        parameter_type: "query",
      },
    ],
    affiliates: [
      {
        id: "source-ada",
        first_name: "Ada",
        last_name: "Partner",
        email: "ada@source.example",
        state: "active",
        campaign: { id: "source-main" },
        links: [
          {
            id: "link-ada",
            token: "ada-source",
            url: "https://merchant.example/?via=ada-source",
          },
        ],
      },
    ],
    referrals: [
      {
        id: "source-customer",
        created_at: "2026-01-01T00:00:00Z",
        // A customer who paid: one who only signed up isn't up for review.
        conversion_state: "conversion",
        became_conversion_at: "2026-01-02T00:00:00Z",
        customer: { id: "merchant-user-42", email: "customer@source.example" },
        affiliate: { id: "source-ada", campaign: { id: "source-main" } },
      },
    ],
    commissions: [
      {
        id: "source-commission",
        amount: 12345,
        currency: "USD",
        state: "due",
        due_at: "2026-02-01T00:00:00Z",
        paid_at: null,
        campaign: { id: "source-main" },
        sale: {
          id: "source-sale",
          charged_at: "2026-01-01T00:00:00Z",
          stripe_charge_id: "ch_source",
          affiliate: { id: "source-ada" },
          referral: { id: "source-customer" },
        },
      },
    ],
    payouts: [],
    affiliate_coupons: [],
  };
  if (
    url.origin !== "https://api.getrewardful.com" ||
    !resource ||
    !pages[resource]
  )
    throw new Error("Unexpected fixture source request");
  return Promise.resolve(
    Response.json({ data: pages[resource], pagination: { next_page: null } }),
  );
}
