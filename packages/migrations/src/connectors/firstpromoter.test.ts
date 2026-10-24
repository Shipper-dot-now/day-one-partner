import { expect, it } from "vitest";
import {
  firstpromoterRewardFromConfiguration,
  firstpromoterUnsupportedReasons,
} from "./firstpromoter-programs.ts";
import { firstpromoterAdapter } from "./provider-firstpromoter.ts";
import { firstpromoterMetadataRecords } from "./provider-firstpromoter-metadata.ts";

const request = (body: object) => () =>
  Promise.resolve({ body, headers: new Headers() });

it("imports campaign destination and cookie metadata without inventing rules", async () => {
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "campaigns", cursor: null },
    request: request([
      {
        id: 8,
        name: "Partners",
        landing_url: "https://merchant.example/start",
        visitor_cookie_life: 45,
        ref_token_param: "?via",
        rewards_for_promoters: [{ reward_id: 12 }],
      },
    ]),
  });
  expect(page.next).toMatchObject({ resource: "campaigns", cursor: "2" });
  expect(page.records[0]).toMatchObject({
    kind: "program",
    id: "8",
    websiteUrl: "https://merchant.example/start",
    original: {
      visitor_cookie_life: 45,
      rewards_for_promoters: [{ reward_id: 12 }],
    },
    rule: null,
  });
  expect(page.records[1]).toMatchObject({
    kind: "configuration",
    id: "campaigns:8",
    programId: "8",
  });
});

it("preserves payout evidence without claiming it reconciles commissions", () => {
  const records = firstpromoterMetadataRecords("payouts", [
    {
      id: 17,
      status: "pending",
      amount: 9000,
      unit: "USD",
      promoter: { id: 3 },
      campaign: { id: 8 },
    },
  ]);
  expect(records[0]).toMatchObject({
    kind: "configuration",
    id: "payouts:17",
    original: { amount: 9000, unit: "USD" },
  });
  expect(records[0]?.issues[0]).toContain(
    "do not identify included commissions",
  );
});

it("preserves malformed campaign metadata as a review record", async () => {
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "campaigns", cursor: null },
    request: request([{ id: "broken" }]),
  });
  expect(page.records[0]).toMatchObject({
    kind: "configuration",
    original: { id: "broken" },
  });
});

it("detects stepped reward schedules as unsupported", () => {
  const reasons = firstpromoterUnsupportedReasons(
    { id: 8, rewards_for_promoters: [{ reward_id: 12 }] },
    [
      {
        id: "12",
        schemas: [
          { unit: "cash", flat_amount: false, rules: [] },
          {
            unit: "cash",
            flat_amount: false,
            rules: [
              {
                type: "customer_age_in_months",
                condition: "greater than",
                value: 1,
              },
            ],
          },
        ],
      },
    ],
  );
  expect(reasons).toContain("reward 12 has multiple reward steps");
  expect(reasons).toContain("reward 12 depends on conditional reward rules");
});

it("blocks product scoped rewards but leaves flat cash rules for review", () => {
  const reasons = firstpromoterUnsupportedReasons(
    {
      id: 8,
      rewards_for_promoters: [
        { reward_id: 12, apply_on: "specific", product_ids: [44] },
      ],
    },
    [{ id: "12", schemas: [{ unit: "cash", flat_amount: true }] }],
  );
  expect(reasons).toContain(
    "FirstPromoter reward applies to a specific billing interval.",
  );
  expect(reasons).toContain(
    "FirstPromoter reward applies only to selected products.",
  );
  expect(reasons).not.toContain("reward 12 uses a flat amount");
});

it("matches only reward records when campaign and reward ids collide", () => {
  const campaignRecord = {
    kind: "configuration",
    id: "campaigns:12",
    original: { id: 12, name: "Campaign" },
  };
  const rewardRecord = {
    kind: "configuration",
    id: "rewards:12",
    original: {
      id: 12,
      schemas: [{ unit: "cash", flat_amount: false, rules: [] }],
    },
  };
  expect(firstpromoterRewardFromConfiguration(campaignRecord, ["12"])).toEqual(
    [],
  );
  expect(
    firstpromoterRewardFromConfiguration(rewardRecord, ["12"]),
  ).toHaveLength(1);
});

it("preserves malformed reward rows instead of aborting discovery", () => {
  const records = firstpromoterMetadataRecords("rewards", [
    { id: "broken", schemas: "not-an-array" },
  ]);
  expect(records[0]).toMatchObject({
    kind: "configuration",
    original: { id: "broken", schemas: "not-an-array" },
  });
});

it("blocks tier rewards even when only one schema is returned", () => {
  expect(
    firstpromoterUnsupportedReasons(
      { rewards_for_promoters: [{ reward_id: 12 }] },
      [
        {
          id: "12",
          promoter_reward_type: "tier",
          schemas: [{ unit: "cash", flat_amount: false }],
        },
      ],
    ),
  ).toContain("reward 12 uses tier rewards");
});
