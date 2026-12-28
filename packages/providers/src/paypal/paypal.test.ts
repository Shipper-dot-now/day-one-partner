import { describe, expect, it } from "vitest";
import { ProviderAuthError, ProviderRequestError } from "../http.ts";
import { createPayPalClient } from "./client.ts";
import { paypalSender } from "./sender.ts";

const credentials = { clientId: "client", clientSecret: "secret" };
const token = {
  access_token: "token-1",
  app_id: "APP-1",
  scope: "openid https://uri.paypal.com/payments/payouts",
};

type Route = (request: Request, url: URL) => Response | Promise<Response>;

/** A PayPal that answers tokens itself and the rest from `route`. */
function fakePayPal(route: Route) {
  const requests: Request[] = [];
  const fetcher = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const url = new URL(request.url);
    if (url.pathname === "/v1/oauth2/token")
      return Promise.resolve(Response.json(token));
    return Promise.resolve(route(request, url));
  };
  return { requests, fetcher };
}

const payment = (key: string, amount: bigint, currency = "USD") => ({
  key,
  amount,
  currency,
  recipientEmail: `${key}@pay.test`,
  recipientName: key,
  note: "Affiliate commissions from Acme",
});

describe("PayPal client", () => {
  it("authenticates with the app's credentials and reads whether it may send Payouts", async () => {
    const { requests, fetcher } = fakePayPal(() => new Response(null));
    const client = createPayPalClient({
      credentials,
      livemode: false,
      fetch: fetcher,
    });
    expect(await client.app()).toEqual({
      appId: "APP-1",
      canSendPayouts: true,
    });
    expect(requests[0]?.url).toBe(
      "https://api-m.sandbox.paypal.com/v1/oauth2/token",
    );
    expect(requests[0]?.headers.get("authorization")).toBe(
      `Basic ${btoa("client:secret")}`,
    );
  });

  it("turns refused credentials into an auth error", async () => {
    const client = createPayPalClient({
      credentials,
      livemode: true,
      fetch: () => Promise.resolve(new Response("{}", { status: 401 })),
    });
    await expect(client.app()).rejects.toBeInstanceOf(ProviderAuthError);
  });
});

describe("PayPal sender", () => {
  it("sends one batch under our key, with exact amounts", async () => {
    const { requests, fetcher } = fakePayPal(() =>
      Response.json(
        { batch_header: { payout_batch_id: "PB-1" } },
        { status: 201 },
      ),
    );
    const sender = paypalSender(
      createPayPalClient({ credentials, livemode: false, fetch: fetcher }),
    );
    const sent = await sender.send(
      [
        payment("p1", 12345n),
        payment("p2", 5000n, "JPY"),
        payment("p3", 123400n, "HUF"),
      ],
      { key: "batch-1-1700000000000" },
    );
    expect(sent).toEqual({
      providerBatchId: "PB-1",
      items: ["p1", "p2", "p3"].map((key) => ({
        key,
        providerItemId: null,
        error: null,
      })),
    });
    const create = requests.find((r) => r.url.endsWith("/v1/payments/payouts"));
    expect(create?.headers.get("paypal-request-id")).toBe(
      "batch-1-1700000000000",
    );
    const body = (await create?.json()) as {
      sender_batch_header: { sender_batch_id: string };
      items: {
        amount: { value: string; currency: string };
        sender_item_id: string;
      }[];
    };
    expect(body.sender_batch_header.sender_batch_id).toBe(
      "batch-1-1700000000000",
    );
    expect(
      body.items.map((i) => [
        i.sender_item_id,
        i.amount.value,
        i.amount.currency,
      ]),
    ).toEqual([
      ["p1", "123.45", "USD"],
      ["p2", "5000", "JPY"],
      ["p3", "1234", "HUF"],
    ]);
  });

  it("reads Payouts not being allowed as a refusal, not a refused key", async () => {
    const { fetcher } = fakePayPal(() =>
      Response.json(
        {
          name: "AUTHORIZATION_ERROR",
          message: "Authorization error occurred",
        },
        { status: 403 },
      ),
    );
    const client = createPayPalClient({
      credentials,
      livemode: false,
      fetch: fetcher,
    });
    const refused = client.createBatch({ senderBatchId: "B-1", payload: {} });
    await expect(refused).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(refused).rejects.toMatchObject({
      code: "AUTHORIZATION_ERROR",
    });
  });

  it("finds the batch it already made when PayPal says the key was used", async () => {
    const { fetcher } = fakePayPal(() =>
      Response.json(
        {
          name: "USER_BUSINESS_ERROR",
          links: [
            {
              href: "https://api-m.sandbox.paypal.com/v1/payments/payouts/PB-9",
              rel: "self",
            },
          ],
        },
        { status: 400 },
      ),
    );
    const sender = paypalSender(
      createPayPalClient({ credentials, livemode: false, fetch: fetcher }),
    );
    const sent = await sender.send([payment("p1", 100n)], { key: "batch-1" });
    expect(sent.providerBatchId).toBe("PB-9");
  });

  it("reads each payment's outcome across pages, in our terms", async () => {
    const item = (key: string, status: string, errors?: object) => ({
      payout_item_id: `ITEM-${key}`,
      transaction_status: status,
      payout_item: { sender_item_id: key },
      ...(errors ? { errors } : {}),
    });
    const { fetcher } = fakePayPal((_request, url) => {
      const page = url.searchParams.get("page");
      return Response.json({
        batch_header: { payout_batch_id: "PB-1", batch_status: "SUCCESS" },
        total_pages: 2,
        items:
          page === "1"
            ? [item("a", "SUCCESS"), item("b", "UNCLAIMED")]
            : [
                item("c", "FAILED", {
                  name: "RECEIVER_UNREGISTERED",
                  message: "No such PayPal account.",
                }),
                item("d", "RETURNED"),
                item("e", "ONHOLD"),
              ],
      });
    });
    const sender = paypalSender(
      createPayPalClient({ credentials, livemode: true, fetch: fetcher }),
    );
    const statuses = await sender.status(
      ["a", "b", "c", "d", "e", "f"].map((key) => ({
        key,
        providerBatchId: "PB-1",
        providerItemId: null,
      })),
    );
    expect(statuses.map((s) => [s.key, s.outcome, s.providerStatus])).toEqual([
      ["a", "paid", "SUCCESS"],
      ["b", "paid", "UNCLAIMED"],
      ["c", "failed", "FAILED"],
      ["d", "returned", "RETURNED"],
      ["e", "pending", "ONHOLD"],
      ["f", "pending", "PENDING"],
    ]);
    expect(statuses[2]?.reason).toBe("No such PayPal account.");
    expect(statuses[0]?.providerItemId).toBe("ITEM-a");
  });

  it("fails every payment of a batch PayPal denied", async () => {
    const { fetcher } = fakePayPal(() =>
      Response.json({
        batch_header: { payout_batch_id: "PB-1", batch_status: "DENIED" },
        items: [],
      }),
    );
    const sender = paypalSender(
      createPayPalClient({ credentials, livemode: true, fetch: fetcher }),
    );
    const [status] = await sender.status([
      { key: "a", providerBatchId: "PB-1", providerItemId: null },
    ]);
    expect(status).toMatchObject({
      outcome: "failed",
      providerStatus: "DENIED",
    });
  });
});
