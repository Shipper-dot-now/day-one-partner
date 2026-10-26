import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createTestApp, type TestApp, WEB_URL } from "../test/harness.ts";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Cloudflare's published always-pass test keys.
const turnstile = {
  siteKey: "1x00000000000000000000AA",
  secretKey: "1x0000000000000000000000000000000AA",
};

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ turnstile });
});
afterAll(() => t.close());
afterEach(() => vi.restoreAllMocks());

const urlOf = (input: unknown) =>
  input instanceof Request ? input.url : String(input);

/** Cloudflare's answer to the token check, without leaving the machine. */
function cloudflareSays(success: boolean) {
  const realFetch = globalThis.fetch;
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) =>
      urlOf(input) === SITEVERIFY
        ? Promise.resolve(Response.json({ success }))
        : realFetch(input, init),
    );
}

const signUp = (headers: Record<string, string> = {}) =>
  t.app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      ...headers,
    },
    body: JSON.stringify({
      email: `${crypto.randomUUID()}@example.test`,
      password: "a-long-password-1",
      name: "Turnstile Test",
    }),
  });

it("gives the dashboard the site key, so it shows the check", async () => {
  const res = await t.app.request("/v1/auth/providers");
  expect(await res.json()).toEqual({
    socialProviders: [],
    turnstileSiteKey: turnstile.siteKey,
  });
});

it("refuses sign-up, sign-in and password resets without a token", async () => {
  const request = (path: string, body: object) =>
    t.app.request(`/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_URL },
      body: JSON.stringify(body),
    });
  const email = "someone@example.test";
  for (const res of [
    await signUp(),
    await request("/sign-in/email", { email, password: "a-long-password-1" }),
    await request("/request-password-reset", { email, redirectTo: "/" }),
  ]) {
    expect(res.status).toBe(400);
  }
});

it("lets a request through when Cloudflare passes its token", async () => {
  const check = cloudflareSays(true);
  const res = await signUp({ "x-captcha-response": "XXXX.DUMMY.TOKEN.XXXX" });
  expect(res.status).toBe(200);
  expect(check.mock.calls.some(([input]) => urlOf(input) === SITEVERIFY)).toBe(
    true,
  );
});

it("refuses a request when Cloudflare rejects its token", async () => {
  cloudflareSays(false);
  const res = await signUp({ "x-captcha-response": "XXXX.DUMMY.TOKEN.XXXX" });
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(res.status).toBeLessThan(500);
});
