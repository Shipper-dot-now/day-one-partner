import { expect, it } from "vitest";
import { firstpromoterAdapter } from "./provider-firstpromoter.ts";
import { sourceRequest } from "./transport.ts";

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

/** FirstPromoter's API, answering every request with `status`. */
function answering(status: number) {
  return sourceRequest({
    source: "firstpromoter",
    credentials: { apiKey: "key", accountId: "account" },
    signal: new AbortController().signal,
    fetch: () => Promise.resolve(Response.json({}, { status })),
  });
}

it("reads no links or payout methods for an archived or deleted promoter", async () => {
  for (const resource of ["links", "payout_methods"])
    expect(
      await firstpromoterAdapter.readPage({
        task: { resource, parentId: "archived-1", cursor: null },
        request: answering(404),
      }),
    ).toEqual({ records: [], next: null });
});

it("stops on a list the source can't provide, naming it", async () => {
  await expect(
    firstpromoterAdapter.readPage({
      task: { resource: "referrals", cursor: null },
      request: answering(404),
    }),
  ).rejects.toThrow("could not provide referrals (HTTP 404)");
});
