import { describe, expect, it } from "vitest";
import { setEnvValues } from "./env-file.ts";
import { methodsToTurnOff } from "./payment-methods.ts";

describe("setEnvValues", () => {
  it("replaces set values in place and adds the rest at the end", () => {
    const text = [
      "DATABASE_URL=postgres://localhost/dop",
      "STRIPE_WEBHOOK_SECRET=whsec_replace_me",
      "# BILLING_PRICE_ID=price_replace_me",
      "",
    ].join("\n");
    expect(
      setEnvValues(text, {
        STRIPE_WEBHOOK_SECRET: "whsec_local",
        BILLING_PRICE_ID: "price_1",
      }),
    ).toBe(
      [
        "DATABASE_URL=postgres://localhost/dop",
        "STRIPE_WEBHOOK_SECRET=whsec_local",
        "# BILLING_PRICE_ID=price_replace_me",
        "",
        "# Added by pnpm stripe:setup",
        "BILLING_PRICE_ID=price_1",
        "",
      ].join("\n"),
    );
  });

  it("changes nothing else when every value is already there", () => {
    const text = "A=1\nB=2\n";
    expect(setEnvValues(text, { B: "3" })).toBe("A=1\nB=3\n");
  });
});

describe("methodsToTurnOff", () => {
  const on = { display_preference: { preference: "on" } };
  const off = { display_preference: { preference: "off" } };

  it("turns off every method that's on, except cards and card wallets", () => {
    expect(
      methodsToTurnOff({
        id: "pmc_1",
        is_default: true,
        card: on,
        apple_pay: on,
        google_pay: on,
        link: on,
        klarna: on,
        cashapp: on,
        amazon_pay: on,
        sepa_debit: off,
      }),
    ).toEqual(["amazon_pay", "cashapp", "klarna"]);
  });
});
