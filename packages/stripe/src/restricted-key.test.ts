import { describe, expect, it } from "vitest";
import { createKeyUrl } from "./key-permissions.ts";
import { checkRestrictedKey } from "./restricted-key.ts";
import {
  authenticationError,
  type FakeResponse,
  fakeStripe,
  permissionError,
  stripeList,
} from "./testing.ts";

const KEY = "rk_test_abc123";

/** A Stripe where every read works, unless `override` answers first. */
function stripeWith(
  override: (path: string) => FakeResponse | undefined = () => undefined,
) {
  return fakeStripe(({ path }) => {
    const answer = override(path);
    if (answer) return answer;
    if (path === "/v1/account") {
      return { status: 200, body: { id: "acct_123", object: "account" } };
    }
    return { status: 200, body: stripeList([]) };
  });
}

describe("checkRestrictedKey", () => {
  it("returns the account a working read-only key belongs to", async () => {
    await expect(
      checkRestrictedKey({
        apiKey: ` ${KEY} `,
        livemode: false,
        client: stripeWith(),
      }),
    ).resolves.toEqual({
      ok: true,
      stripeAccountId: "acct_123",
      livemode: false,
    });
  });

  it("refuses full secret keys and anything that isn't a key", async () => {
    for (const apiKey of ["sk_test_abc123", "pk_test_abc", "hello"]) {
      await expect(
        checkRestrictedKey({ apiKey, livemode: false, client: stripeWith() }),
      ).resolves.toEqual({ ok: false, reason: "not_restricted" });
    }
  });

  it("refuses a key from the other mode", async () => {
    await expect(
      checkRestrictedKey({ apiKey: KEY, livemode: true, client: stripeWith() }),
    ).resolves.toEqual({ ok: false, reason: "wrong_mode" });
  });

  it("reports a key Stripe doesn't recognise", async () => {
    const client = stripeWith(() => authenticationError);
    await expect(
      checkRestrictedKey({ apiKey: KEY, livemode: false, client }),
    ).resolves.toEqual({ ok: false, reason: "invalid" });
  });

  it("names every permission the key is missing", async () => {
    const client = stripeWith((path) =>
      path === "/v1/disputes" || path === "/v1/customers"
        ? permissionError
        : undefined,
    );
    await expect(
      checkRestrictedKey({ apiKey: KEY, livemode: false, client }),
    ).resolves.toEqual({
      ok: false,
      reason: "missing_permissions",
      missing: ["Customers", "Disputes"],
    });
  });

  it("lets Stripe outages surface as errors, not as a bad key", async () => {
    const client = stripeWith((path) =>
      path === "/v1/charges"
        ? {
            status: 500,
            body: { error: { type: "api_error", message: "down" } },
          }
        : undefined,
    );
    await expect(
      checkRestrictedKey({ apiKey: KEY, livemode: false, client }),
    ).rejects.toThrow();
  });
});

describe("createKeyUrl", () => {
  it("opens the right mode's key form with our name and permissions", () => {
    const url = new URL(createKeyUrl(false));
    expect(url.pathname).toBe("/test/apikeys/create");
    expect(url.searchParams.get("name")).toBe("Day One Partner");
    expect(url.searchParams.getAll("permissions[]")).toContain(
      "rak_event_read",
    );
    expect(new URL(createKeyUrl(true)).pathname).toBe("/apikeys/create");
  });
});
