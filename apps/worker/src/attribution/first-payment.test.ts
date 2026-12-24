import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { expect, it } from "vitest";
import { stripeFirstPayment } from "./first-payment.ts";

it("finds a customer kept in lowercase when the sale's email has capitals", async () => {
  const stripe = fakeStripe(({ path, query }) => {
    const known =
      path === "/v1/customers" && query.get("email") === "ada@x.test";
    const paid = path === "/v1/charges" && query.get("customer") === "cus_old";
    return {
      status: 200,
      body: stripeList([
        ...(known ? [{ id: "cus_old", object: "customer" }] : []),
        ...(paid
          ? [{ id: "ch_1", status: "succeeded", amount: 500, created: 1_000 }]
          : []),
      ]),
    };
  })("rk_test_x");
  const sale = { stripeCustomerId: "cus_new", email: "Ada@X.test" };
  expect(await stripeFirstPayment(stripe, sale)).toEqual({
    at: new Date(1_000_000),
  });
});
