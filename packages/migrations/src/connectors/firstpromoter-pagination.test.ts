import { expect, it } from "vitest";
import { firstpromoterAdapter } from "./provider-firstpromoter.ts";
import type { SourceRecord, SourceTask } from "./types.ts";

it("reads payout continuations without following the pagination link's host", async () => {
  const calls: object[] = [];
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "payouts", cursor: null },
    request: (path, query) => {
      calls.push({ path, query });
      return Promise.resolve({
        body: [
          {
            id: 1,
            status: "completed",
            promoter: { id: 3 },
            campaign: { id: 8 },
          },
        ],
        headers: new Headers({
          link: '<https://firstpromoter.com/api/v2/company/payouts?page=2&per_page=50>; rel="next"',
        }),
      });
    },
  });
  expect(calls).toEqual([
    { path: "/payouts", query: { page: "1", per_page: "100" } },
  ]);
  expect(page.next).toEqual({ resource: "payouts", cursor: "2" });
  expect(page.records).toMatchObject([
    { kind: "payout", id: "1", status: "paid", programId: "8" },
  ]);
});

it("discovers every campaign when the source has more than one page", async () => {
  let task: SourceTask | null = { resource: "campaigns", cursor: null };
  const records: SourceRecord[] = [];
  while (task) {
    const page = await firstpromoterAdapter.readPage({
      task,
      request: (_path, query) => {
        const cursor = Number(query?.page ?? 1);
        const count = cursor === 1 ? 50 : 0;
        const rows = Array.from({ length: count }, (_, index) => ({
          id: index + 1,
          name: `Campaign ${index}`,
        }));
        if (cursor === 2) rows.push({ id: 51, name: "Final campaign" });
        return Promise.resolve({
          body: rows,
          headers: new Headers(),
        });
      },
    });
    records.push(...page.records);
    task = page.next;
  }
  expect(records.filter((record) => record.kind === "program")).toHaveLength(
    51,
  );
  expect(records).toContainEqual(
    expect.objectContaining({ kind: "program", id: "51" }),
  );
});

it("stops at the last payout page when the header has no next relation", async () => {
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "payouts", cursor: "5" },
    request: () =>
      Promise.resolve({
        body: [{ id: 235, status: "completed" }],
        headers: new Headers({
          link: '<https://firstpromoter.com/api/v2/company/payouts?page=4>; rel="prev"',
        }),
      }),
  });
  expect(page.next).toBeNull();
});

it("keeps the unpaginated reward configuration endpoint unchanged", async () => {
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "rewards", cursor: null },
    request: (_path, query) => {
      expect(query).toBeUndefined();
      return Promise.resolve({
        body: [{ id: 1, name: "Reward" }],
        headers: new Headers(),
      });
    },
  });
  expect(page.next).toBeNull();
  expect(page.records).toMatchObject([
    { kind: "configuration", id: "rewards:1" },
  ]);
});

it("rejects an invalid page cursor instead of restarting from the first page", async () => {
  await expect(
    firstpromoterAdapter.readPage({
      task: { resource: "payouts", cursor: null },
      request: () =>
        Promise.resolve({
          body: [{ id: 1 }],
          headers: new Headers({
            link: '<https://firstpromoter.com/api/v2/company/payouts?page=invalid>; rel="next"',
          }),
        }),
    }),
  ).rejects.toThrow("pagination cursor");
});

it("rejects a pagination link that moves backwards", async () => {
  await expect(
    firstpromoterAdapter.readPage({
      task: { resource: "payouts", cursor: "3" },
      request: () =>
        Promise.resolve({
          body: [{ id: 1 }],
          headers: new Headers({
            link: '<https://firstpromoter.com/api/v2/company/payouts?page=2>; rel="next"',
          }),
        }),
    }),
  ).rejects.toThrow("pagination cursor");
});
