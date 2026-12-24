import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { TrackingInstructions } from "./tracking-instructions";

const samples: string[] = [];
let programs: { customerCouponId: string | null }[] | undefined;
vi.mock("@/components/program/queries", () => ({
  usePrograms: () => ({ data: programs }),
}));
vi.mock("./queries", () => ({ useConnectedProviders: () => ["stripe"] }));
vi.mock("./tracking-snippet", () => ({
  useDashboardOrigin: () => "https://dashboard.example",
  useTrackingSnippet: () => "",
}));
vi.mock("./test-sale", () => ({ TestSale: () => null }));
vi.mock("./ai-setup", () => ({ AiSetup: () => null }));
vi.mock("./discount-code-tracking", () => ({
  DiscountCodeTracking: () => null,
}));
vi.mock("@/components/code-block", () => ({
  CodeBlock: ({ code }: { code: string }) => {
    samples.push(code);
    return null;
  },
}));

function checkout(coupons: (string | null)[] | undefined) {
  programs = coupons?.map((customerCouponId) => ({ customerCouponId }));
  samples.length = 0;
  renderToStaticMarkup(<TrackingInstructions workspaceId="ws_demo" />);
  const snippet = samples.find((code) =>
    code.includes("stripe.checkout.sessions.create"),
  );
  if (!snippet) throw new Error("Missing Stripe Checkout example");
  const server = snippet.slice(snippet.indexOf("// On your server"));
  return new Function(
    "stripe",
    "referral",
    "fetch",
    `return (async () => { ${server} })()`,
  );
}

it.each([
  [null, "SAVE20"],
  ["SAVE20", null],
  ["SAVE20", "OTHER"],
])(
  "looks up each referral when program coupons are %s and %s",
  async (a, b) => {
    const run = checkout([a, b]);
    const create = vi.fn();
    const stripe = { checkout: { sessions: { create } } };
    const lookup = vi.fn((url: string, init: RequestInit) => {
      expect(url).toBe("https://dashboard.example/v1/track/offer");
      expect(init.method).toBe("POST");
      const { key, referral } = JSON.parse(String(init.body));
      expect(key).toBe("ws_demo");
      return Promise.resolve(
        Response.json({ coupon: referral === "ada" ? a : b }),
      );
    });
    for (const [referral, coupon] of [
      ["ada", a],
      ["carol", b],
      [null, null],
    ]) {
      await run(stripe, referral, lookup);
      expect(create).toHaveBeenLastCalledWith({
        ...(referral && { metadata: { dop_referral: referral } }),
        ...(coupon && { discounts: [{ coupon }] }),
      });
    }
    expect(lookup).toHaveBeenCalledTimes(2);
  },
);

it.each([null, "SAVE20"])(
  "keeps a uniform program offer of %s without a lookup",
  async (coupon) => {
    const create = vi.fn();
    const lookup = vi.fn();
    const run = checkout([coupon, coupon]);
    await run({ checkout: { sessions: { create } } }, "ada", lookup);
    expect(lookup).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({
      metadata: { dop_referral: "ada" },
      ...(coupon && { discounts: [{ coupon }] }),
    });
  },
);

it.each([
  { state: "still loading", coupons: undefined },
  {
    state: "full price between duplicate coupons",
    coupons: ["SAVE5", null, "SAVE5"],
  },
  { state: "two full price programs first", coupons: [null, null, "SAVE5"] },
])("uses live offers when the program list is $state", async ({ coupons }) => {
  const run = checkout(coupons);
  const create = vi.fn();
  const lookup = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ coupon: "SAVE5" }))
    .mockResolvedValueOnce(Response.json({ coupon: null }));
  for (const referral of ["carol", "ada"])
    await run({ checkout: { sessions: { create } } }, referral, lookup);
  expect(create.mock.calls).toEqual([
    [{ metadata: { dop_referral: "carol" }, discounts: [{ coupon: "SAVE5" }] }],
    [{ metadata: { dop_referral: "ada" } }],
  ]);
  expect(lookup).toHaveBeenCalledTimes(2);
});
