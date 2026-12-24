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
          ? [
              {
                id: "ch_1",
                status: "succeeded",
                paid: true,
                captured: true,
                amount_captured: 500,
                amount: 500,
                created: 1_000,
              },
            ]
          : []),
      ]),
    };
  })("rk_test_x");
  const sale = { stripeCustomerId: "cus_new", email: "Ada@X.test" };
  expect(await stripeFirstPayment(stripe, sale)).toEqual({
    at: new Date(1_000_000),
  });
});

it.each([0, 2])(
  "reads past a page of card checks to find %i cents collected on an older customer",
  async (amount) => {
    const stripe = fakeStripe(({ path, query }) => {
      if (path === "/v1/customers") {
        const older = query.has("starting_after");
        const page = older
          ? [{ id: "cus_old" }]
          : Array.from({ length: 25 }, (_, i) => ({ id: `cus_${i}` }));
        return { status: 200, body: stripeList(page, !older) };
      }
      const id = query.get("customer");
      const funds = id === "cus_old" ? amount : 0;
      return {
        status: 200,
        body: stripeList([
          {
            id: `ch_${id}`,
            status: "succeeded",
            paid: true,
            captured: funds > 0,
            amount_captured: funds,
            amount: 100,
            created: 1000,
          },
        ]),
      };
    })("rk_test_history");
    expect(
      await stripeFirstPayment(stripe, {
        stripeCustomerId: "cus_0",
        email: "a@x.test",
      }),
    ).toEqual({ at: amount ? new Date(1000000) : null });
  },
);
