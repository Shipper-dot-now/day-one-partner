import { expect, it } from "vitest";
import { fingerprint } from "../records.ts";
import { discoveryTasks, readDiscoveryPages } from "./discovery-pages.ts";
import { SourceUnavailable } from "./transport.ts";
import type { SourceRequest, SourceTask } from "./types.ts";

const links: SourceTask[] = Array.from({ length: 12 }, (_, index) => ({
  resource: "links",
  parentId: String(index + 1),
  cursor: null,
}));
const referral = { resource: "referrals", cursor: null };

it("reads ten FirstPromoter link tasks concurrently with their original promoter identities", async () => {
  let active = 0;
  let peak = 0;
  const paths: string[] = [];
  const result = await readDiscoveryPages({
    source: "firstpromoter",
    tasks: links,
    request: async (path) => {
      paths.push(path);
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return linkResponse(path);
    },
  });
  expect(peak).toBe(10);
  expect(result.consumed).toBe(10);
  expect(paths).toHaveLength(10);
  expect(result.records).toMatchObject(
    Array.from({ length: 10 }, (_, index) => index + 1).map((id) => ({
      kind: "link",
      promoterId: String(id),
      code: `partner${id}`,
    })),
  );
});

it("does not batch across a resource boundary or change other providers", () => {
  const tasks = [...links.slice(0, 2), referral, ...links.slice(2)];
  expect(discoveryTasks({ source: "firstpromoter", tasks })).toEqual(
    links.slice(0, 2),
  );
  expect(discoveryTasks({ source: "rewardful", tasks })).toEqual(
    links.slice(0, 1),
  );
});

it("keeps a batch retryable when one source request is rate limited", async () => {
  const request: SourceRequest = (path) => {
    if (path.includes("/3/")) return Promise.reject(new SourceUnavailable(60));
    return Promise.resolve(linkResponse(path));
  };
  await expect(
    readDiscoveryPages({ source: "firstpromoter", tasks: links, request }),
  ).rejects.toMatchObject({ retryAfter: 60 });
});

it("defers extra links until remaining core source pages have been read", async () => {
  const result = await readDiscoveryPages({
    source: "firstpromoter",
    tasks: [{ resource: "promoters", cursor: null }, referral],
    request: () =>
      Promise.resolve({
        body: {
          data: [
            {
              id: 7,
              email: "partner@example.test",
              name: "Partner",
              promoter_campaigns: [],
            },
          ],
        },
        headers: new Headers(),
      }),
  });
  expect(result.consumed).toBe(1);
  expect(result.before).toMatchObject([{ resource: "promoters", cursor: "2" }]);
  expect(result.after).toEqual([
    { resource: "links", parentId: "7", cursor: null },
  ]);
});

it("still rejects a provider that repeats a page instead of advancing", async () => {
  const request: SourceRequest = () =>
    Promise.resolve({
      body: [{ id: "invalid", amount: "unreadable" }],
      headers: new Headers(),
    });
  const first = await readDiscoveryPages({
    source: "firstpromoter",
    tasks: [{ resource: "commissions", cursor: null }],
    request,
  });
  await expect(
    readDiscoveryPages({
      source: "firstpromoter",
      tasks: [
        {
          resource: "commissions",
          cursor: "2",
          context: { previousPageHash: fingerprint(first.records) },
        },
      ],
      request,
    }),
  ).rejects.toThrow("repeated a page");
});

function linkResponse(path: string) {
  const id = path.split("/")[2] ?? "missing";
  return {
    body: [
      {
        id: `link${id}`,
        url: `https://merchant.example/?fpr=partner${id}`,
        campaign: { id: 1 },
      },
    ],
    headers: new Headers(),
  };
}
