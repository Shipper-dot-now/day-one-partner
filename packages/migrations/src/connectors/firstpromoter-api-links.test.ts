import { expect, it } from "vitest";
import { firstpromoterAdapter } from "./provider-firstpromoter.ts";

it("reads FirstPromoter API referral links with each campaign's parameter", async () => {
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "links", parentId: "promoter-1", cursor: null },
    request: () =>
      Promise.resolve({
        body: [
          {
            id: "link-1",
            url: "https://merchant.example/?_by=ada",
            campaign: { id: 2 },
          },
          {
            id: "link-2",
            url: "https://merchant.example/?fp_ref=ada-vip",
            campaign: { id: 2 },
          },
        ],
        headers: new Headers(),
      }),
  });

  expect(page.records).toMatchObject([
    { kind: "link", code: "ada", parameter: "_by" },
    { kind: "link", code: "ada-vip", parameter: "fp_ref" },
  ]);
});
