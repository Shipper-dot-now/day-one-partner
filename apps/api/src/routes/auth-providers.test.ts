import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp, WEB_URL } from "../test/harness.ts";

const google = { clientId: "google-client-id", clientSecret: "google-secret" };

describe("without Google configured", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it("offers email and password only", async () => {
    const res = await t.app.request("/v1/auth/providers");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      socialProviders: [],
      turnstileSiteKey: null,
    });
  });

  it("refuses to start a Google sign-in", async () => {
    const res = await t.app.request("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_URL },
      body: JSON.stringify({ provider: "google", callbackURL: "/" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("with Google configured", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ google });
  });
  afterAll(() => t.close());

  it("lists Google for the dashboard", async () => {
    const res = await t.app.request("/v1/auth/providers");
    expect(await res.json()).toEqual({
      socialProviders: ["google"],
      turnstileSiteKey: null,
    });
  });

  it("sends the browser to Google's account picker, returning via the dashboard", async () => {
    const res = await t.app.request("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_URL },
      body: JSON.stringify({ provider: "google", callbackURL: "/onboarding" }),
    });
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const target = new URL(url);
    expect(target.origin).toBe("https://accounts.google.com");
    expect(target.searchParams.get("client_id")).toBe(google.clientId);
    expect(target.searchParams.get("prompt")).toBe("select_account");
    expect(target.searchParams.get("redirect_uri")).toBe(
      `${WEB_URL}/api/auth/callback/google`,
    );
    expect(target.searchParams.get("state")).toBeTruthy();
  });

  it("rejects a callback URL on another site", async () => {
    const res = await t.app.request("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: WEB_URL },
      body: JSON.stringify({
        provider: "google",
        callbackURL: "https://evil.example/",
      }),
    });
    expect(res.status).toBe(403);
  });

  it("returns failed Google sign-ins to the dashboard's sign-in page", async () => {
    const res = await t.app.request(
      "/api/auth/callback/google?state=forged&code=forged",
    );
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("Location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(`${WEB_URL}/sign-in`);
    expect(location.searchParams.get("error")).toBeTruthy();
  });
});
