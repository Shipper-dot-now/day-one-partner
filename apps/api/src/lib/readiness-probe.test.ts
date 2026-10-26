import { expect, it } from "vitest";
import { createReadinessProbe } from "./readiness-probe.ts";

function counted() {
  let calls = 0;
  return {
    check: async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
    },
    calls: () => calls,
  };
}

it("shares one check among requests arriving together", async () => {
  const database = counted();
  const probe = createReadinessProbe(database.check);
  await Promise.all([probe(), probe(), probe()]);
  expect(database.calls()).toBe(1);
});

it("checks once per request when not sharing, as on Cloudflare", async () => {
  const database = counted();
  const probe = createReadinessProbe(database.check, { share: false });
  await Promise.all([probe(), probe(), probe()]);
  expect(database.calls()).toBe(3);
});
