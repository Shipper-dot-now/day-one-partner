import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ProgramJson } from "../programs/json.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function owner() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, base: `/v1/workspaces/${workspaceId}/programs` };
}

it("round-trips an initial rate and preserves it through unrelated edits", async () => {
  const { cookie, base } = await owner();
  const commission = {
    reward: { type: "percentage", basisPoints: 2_000 },
    duration: { type: "lifetime" },
    initialReward: { basisPoints: 5_000, payments: 1 },
  };
  const created = await parsed(
    t.app.request(base, asUser(cookie, "POST", newProgram({ commission }))),
    ProgramJson,
  );
  expect(created.commission).toEqual(commission);
  const edited = await parsed(
    t.app.request(
      `${base}/${created.id}`,
      asUser(cookie, "PATCH", { name: "Updated" }),
    ),
    ProgramJson,
  );
  expect(edited.commission).toEqual(commission);
  const changed = await parsed(
    t.app.request(
      `${base}/${created.id}`,
      asUser(cookie, "PATCH", {
        commission: {
          ...commission,
          initialReward: { basisPoints: 4_000, payments: 2 },
        },
      }),
    ),
    ProgramJson,
  );
  expect(changed.commission.initialReward).toEqual({
    basisPoints: 4_000,
    payments: 2,
  });
  const cleared = await parsed(
    t.app.request(
      `${base}/${created.id}`,
      asUser(cookie, "PATCH", {
        commission: {
          reward: commission.reward,
          duration: commission.duration,
        },
      }),
    ),
    ProgramJson,
  );
  expect(cleared.commission.initialReward).toBeUndefined();
});

it.each([
  {
    reward: { type: "percentage", basisPoints: 2_000 },
    duration: { type: "once" },
  },
  {
    reward: { type: "flat", amount: { amount: "100", currency: "USD" } },
    duration: { type: "lifetime" },
  },
])("rejects an initial rate for an incompatible rule %#", async (rule) => {
  const { cookie, base } = await owner();
  const res = await t.app.request(
    base,
    asUser(
      cookie,
      "POST",
      newProgram({
        commission: {
          ...rule,
          initialReward: { basisPoints: 5_000, payments: 1 },
        },
      }),
    ),
  );
  expect(res.status).toBe(422);
});
