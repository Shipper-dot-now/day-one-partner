import { money } from "@dop/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { billingConfig, billingEnv } from "./billing-config.ts";

const parse = (env: Record<string, string>) =>
  billingConfig(z.object(billingEnv).parse(env));

describe("billingConfig", () => {
  it("is off without a price, so self-hosted installs charge nothing", () => {
    expect(parse({})).toBeNull();
    expect(parse({ BILLING_PRICE_ID: "" })).toBeNull();
  });

  it("defaults to a flat plan, free up to $10,000 of gross revenue", () => {
    expect(parse({ BILLING_PRICE_ID: "price_1" })).toEqual({
      priceId: "price_1",
      plan: { model: "flat", freeUpTo: money(1_000_000n, "USD") },
      basis: "total_revenue",
    });
  });

  it("reads a percentage plan exactly", () => {
    expect(
      parse({
        BILLING_PRICE_ID: "price_1",
        BILLING_MODEL: "percentage",
        BILLING_FREE_UP_TO_USD: "7500.50",
        BILLING_RATE_PERCENT: "1.5",
        BILLING_USAGE_BASIS: "total_revenue",
      }),
    ).toEqual({
      priceId: "price_1",
      plan: {
        model: "percentage",
        freeUpTo: money(750_050n, "USD"),
        basisPoints: 150,
      },
      basis: "total_revenue",
    });
    expect(
      parse({
        BILLING_PRICE_ID: "price_1",
        BILLING_MODEL: "percentage",
        BILLING_RATE_PERCENT: "0.05",
      })?.plan,
    ).toMatchObject({ basisPoints: 5 });
  });

  it("reads a fixed fee for each month over the limit", () => {
    expect(
      parse({
        BILLING_PRICE_ID: "price_1",
        BILLING_MODEL: "monthly_fee",
        BILLING_MONTHLY_FEE_USD: "49",
      }),
    ).toEqual({
      priceId: "price_1",
      plan: {
        model: "monthly_fee",
        freeUpTo: money(1_000_000n, "USD"),
        fee: money(4_900n, "USD"),
      },
      basis: "total_revenue",
    });
  });

  it("refuses a monthly-fee plan without a fee", () => {
    for (const fee of [undefined, "0"]) {
      expect(() =>
        parse({
          BILLING_PRICE_ID: "price_1",
          BILLING_MODEL: "monthly_fee",
          ...(fee === undefined ? {} : { BILLING_MONTHLY_FEE_USD: fee }),
        }),
      ).toThrow(/BILLING_MONTHLY_FEE_USD/);
    }
  });

  it("refuses values it can't read exactly", () => {
    for (const bad of [
      { BILLING_FREE_UP_TO_USD: "5,000" },
      { BILLING_RATE_PERCENT: "1.555" },
      { BILLING_RATE_PERCENT: "101" },
      { BILLING_MODEL: "tiered" },
    ]) {
      expect(() => parse({ BILLING_PRICE_ID: "price_1", ...bad })).toThrow();
    }
  });

  it("takes MRR only with a monthly fee", () => {
    const env = { BILLING_PRICE_ID: "price_1", BILLING_USAGE_BASIS: "mrr" };
    expect(() => parse(env)).toThrow("monthly_fee");
    const config = parse({
      ...env,
      BILLING_MODEL: "monthly_fee",
      BILLING_MONTHLY_FEE_USD: "49",
    });
    expect(config?.basis).toBe("mrr");
  });
});
