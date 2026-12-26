import { expect, it } from "vitest";
import { eachCustomer, type Tally } from "./tally.ts";

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

it("checks a few customers at once, all of them, and reports a failure", async () => {
  const tally: Tally = { checked: {}, fixed: {} };
  const rows = Array.from({ length: 30 }, (_, n) => ({ id: `cus_${n}` }));
  const seen: string[] = [];
  let running = 0;
  let most = 0;
  await eachCustomer(tally, [{ id: null }, ...rows], async (_row, customer) => {
    running++;
    most = Math.max(most, running);
    await pause();
    running--;
    seen.push(customer);
    if (customer === "cus_3") throw new Error("Stripe is unavailable");
  });
  expect(new Set(seen)).toEqual(new Set(rows.map((row) => row.id)));
  expect(seen).toHaveLength(30);
  expect(most).toBe(4);
  expect(tally.failure?.message).toBe("Stripe is unavailable");
});
