import { authTables } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { UnsecuredJWT } from "jose";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import {
  createTestApp,
  sessionCookie,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";

const google = { clientId: "google-client-id", clientSecret: "google-secret" };
const PASSWORD = "correct horse battery";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ google });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterEach(() => vi.restoreAllMocks());
afterAll(() => t.close());

type GoogleProfile = { email: string; emailVerified: boolean };

/** Google's token endpoint, answering with an ID token for this profile. */
function googleAnswers(profile: GoogleProfile) {
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://oauth2.googleapis.com/token")) {
      return await realFetch(input, init);
    }
    const idToken = new UnsecuredJWT({
      sub: `google-${profile.email}`,
      email: profile.email,
      email_verified: profile.emailVerified,
      name: "Google Name",
      aud: google.clientId,
      iss: "https://accounts.google.com",
    })
      .setIssuedAt()
      .setExpirationTime("1h")
      .encode();
    return Response.json({
      access_token: "google-access-token",
      id_token: idToken,
      expires_in: 3600,
      token_type: "Bearer",
      scope: "openid email profile",
    });
  });
}

/** Runs "Continue with Google" to the end; returns where it lands. */
async function continueWithGoogle(profile: GoogleProfile) {
  googleAnswers(profile);
  const start = await t.app.request("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({ provider: "google", callbackURL: "/" }),
  });
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state") ?? "";
  const callback = await t.app.request(
    `/api/auth/callback/google?code=google-code&state=${state}`,
    { headers: { Cookie: sessionCookie(start) } },
  );
  const location = new URL(callback.headers.get("Location") ?? "", WEB_URL);
  return { location, cookie: sessionCookie(callback) };
}

async function userByEmail(email: string) {
  const [found] = await t.deps.db
    .select()
    .from(authTables.user)
    .where(eq(authTables.user.email, email));
  return found;
}

async function providersOf(userId: string) {
  const rows = await t.deps.db
    .select({ providerId: authTables.account.providerId })
    .from(authTables.account)
    .where(eq(authTables.account.userId, userId));
  return rows.map((row) => row.providerId).sort();
}

function signInWithPassword(email: string) {
  return t.app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
}

async function hasSession(cookie: string) {
  const res = await t.app.request("/api/auth/get-session", {
    headers: { Cookie: cookie },
  });
  const body = (await res.json()) as { user?: { email: string } } | null;
  return body?.user?.email ?? null;
}

it("lets an imported promoter, never confirmed and without a password, sign in with Google", async () => {
  const email = "imported@example.test";
  await t.deps.db.insert(authTables.user).values({
    id: "imported-user",
    name: "Imported Promoter",
    email,
    emailVerified: false,
  });

  const { location, cookie } = await continueWithGoogle({
    email,
    emailVerified: true,
  });

  expect(location.searchParams.get("error")).toBeNull();
  expect(await hasSession(cookie)).toBe(email);
  const user = await userByEmail(email);
  expect(user?.id).toBe("imported-user");
  expect(user?.emailVerified).toBe(true);
  expect(await providersOf("imported-user")).toEqual(["google"]);
});

it("removes the unproven password when Google claims an unconfirmed sign-up", async () => {
  const email = "squatted@example.test";
  const signedUp = await t.app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({ name: "Someone Else", email, password: PASSWORD }),
  });
  expect(signedUp.ok).toBe(true);
  const before = await userByEmail(email);
  if (!before) throw new Error("sign-up didn't create the user");
  expect(await providersOf(before.id)).toEqual(["credential"]);

  const { cookie } = await continueWithGoogle({ email, emailVerified: true });

  expect(await hasSession(cookie)).toBe(email);
  expect(await providersOf(before.id)).toEqual(["google"]);
  expect((await signInWithPassword(email)).ok).toBe(false);
});

it("keeps a confirmed account's password when Google joins it", async () => {
  const email = "confirmed@example.test";
  await signUp(t.app, email);
  const user = await userByEmail(email);
  if (!user) throw new Error("sign-up didn't create the user");

  const { cookie } = await continueWithGoogle({ email, emailVerified: true });

  expect(await hasSession(cookie)).toBe(email);
  expect(await providersOf(user.id)).toEqual(["credential", "google"]);
  expect((await signInWithPassword(email)).ok).toBe(true);
});

it("refuses a Google address Google hasn't verified, and changes nothing", async () => {
  const email = "unverified-at-google@example.test";
  await t.deps.db.insert(authTables.user).values({
    id: "imported-2",
    name: "Imported",
    email,
    emailVerified: false,
  });

  const { location, cookie } = await continueWithGoogle({
    email,
    emailVerified: false,
  });

  expect(location.searchParams.get("error")).toBe("account_not_linked");
  expect(await hasSession(cookie)).toBeNull();
  expect(await providersOf("imported-2")).toEqual([]);
  const [linked] = await t.deps.db
    .select()
    .from(authTables.account)
    .where(
      and(
        eq(authTables.account.userId, "imported-2"),
        eq(authTables.account.providerId, "google"),
      ),
    );
  expect(linked).toBeUndefined();
});
