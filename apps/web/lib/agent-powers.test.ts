import { expect, it } from "vitest";
import { agentPowers } from "./agent-powers";

const text = [
  ...agentPowers.anyone,
  ...agentPowers.managers,
  agentPowers.never,
].join("\n");

it("names what an agent can do with money and data", () => {
  for (const power of [
    /payout details/,
    /download/i,
    /another web address/,
    /change rates/,
    /create payouts/i,
    /mark payouts as paid/,
  ])
    expect(text).toMatch(power);
});

it("is plain words, with no long dashes", () => {
  expect(text).not.toMatch(/[\u2013\u2014]/);
});
