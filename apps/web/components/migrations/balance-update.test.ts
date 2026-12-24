import { expect, it } from "vitest";
import { canUpdateBalances } from "./balance-update";

it("hides balance updates once source payouts have been confirmed off", () => {
  const connector = {
    cutoverAt: "2026-03-10T00:00:00Z",
    phase: "finish",
    status: "completed",
    sourceStoppedAt: null,
  } as const;
  expect(canUpdateBalances(connector)).toBe(true);
  const stopped = { ...connector, sourceStoppedAt: "2026-03-11T00:00:00Z" };
  expect(canUpdateBalances(stopped)).toBe(false);
});
