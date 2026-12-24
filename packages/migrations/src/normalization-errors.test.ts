import { describe, expect, it } from "vitest";
import { normalizeExportRow } from "./normalize.ts";

const input = {
  source: "rewardful" as const,
  kind: "promoters" as const,
  mapping: {},
  index: 0,
};
describe("actionable normalization errors", () => {
  it("identifies a FirstPromoter file selected as Rewardful before misleading code validation", () => {
    expect(() =>
      normalizeExportRow({
        ...input,
        row: {
          id: "p1",
          email: "private@example.test",
          default_campaign_state: "accepted",
          default_referral_link: "https://company.example/?deal=partner",
        },
      }),
    ).toThrow("FirstPromoter promoter export, but Rewardful is selected");
  });
  it("identifies a Rewardful file selected as FirstPromoter", () => {
    expect(() =>
      normalizeExportRow({
        ...input,
        source: "firstpromoter",
        row: {
          ID: "a1",
          Email: "private@example.test",
          State: "active",
          Tokens: "partner",
        },
      }),
    ).toThrow("Rewardful promoter export, but FirstPromoter is selected");
  });
  it("names failed fields without leaking values or unrelated financial advice", () => {
    let message = "";
    try {
      normalizeExportRow({
        ...input,
        index: 7,
        row: {
          id: "p1",
          email: "private-invalid-email",
          name: "Private Name",
          status: "approved",
          codes: "private.invalid.code",
        },
      });
    } catch (error) {
      if (error instanceof Error) message = error.message;
    }
    expect(message).toContain("Row 8");
    expect(message).toContain("email (valid email address)");
    expect(message).toContain("codes (1 to 20 referral codes");
    expect(message).not.toMatch(/private|Private|balance|commission/);
  });
  it("only suggests integer minor units for a balance error", () => {
    expect(() =>
      normalizeExportRow({
        ...input,
        kind: "balances",
        row: {
          id: "b1",
          promoter_id: "p1",
          amount_minor: "12.50",
          currency: "USD",
        },
      }),
    ).toThrow("amount (positive integer minor units");
  });
});

it.each(["true", "false", "", null, 1])(
  "rejects a nonboolean hold flag %j",
  (held) => {
    expect(() =>
      normalizeExportRow({
        ...input,
        kind: "balances",
        row: {
          id: "b",
          promoter_id: "p",
          amount_minor: "1",
          currency: "USD",
          held,
        },
      }),
    ).toThrow("held");
  },
);

it("reads a mapped JSON hold without treating a missing mapping target as payable", () => {
  const balance = {
    ...input,
    kind: "balances" as const,
    mapping: { held: "flags.review" },
  };
  const row = { id: "b", promoter_id: "p", amount_minor: "1", currency: "USD" };
  expect(
    normalizeExportRow({
      ...balance,
      row: { ...row, flags: { review: true } },
    }),
  ).toMatchObject({ data: { held: true } });
  expect(() => normalizeExportRow({ ...balance, row })).toThrow("held");
});
