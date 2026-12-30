import { randomBytes } from "node:crypto";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import { createIpHasher } from "@dop/core";
import {
  createDatabaseProbe,
  createDb,
  createRequestDatabase,
  databaseRateLimiter,
  member,
  user,
} from "@dop/db";
import { type RenderedEmail, renderEmail } from "@dop/email";
import { createLogger } from "@dop/logger";
import { type Fetch, providerClients } from "@dop/providers";
import { createJobQueue } from "@dop/queue";
import {
  createConnectionStore,
  createStripeAppOAuth,
  createStripeClient,
  createTokenCipher,
  type Stripe,
} from "@dop/stripe";
import { eq } from "drizzle-orm";
import { inject } from "vitest";
import { z } from "zod";
import { createApp } from "../app.ts";
import { type Auth, createAuth, type GoogleClient } from "../auth/auth.ts";
import type { AppDeps } from "../context.ts";
import { createStateSigner } from "../lib/signed-state.ts";
import { createMailer } from "../mailer.ts";
import { readTrackerSource } from "../tracking/read-tracker.ts";
import type { SightingGate } from "../tracking/sighting-gate.ts";

export const WEB_URL = "http://localhost:3000";
export const WEBHOOK_SECRET = "whsec_test_secret";
const SECRET = "test-secret-that-is-at-least-32-characters-long";

/** Stands in for Stripe's OAuth token endpoint; tests choose each answer. */
export type TokenEndpoint = (body: URLSearchParams) => {
  status: number;
  body: unknown;
};

/** Tests serve metadata documents themselves; nothing leaves the process. */
const noClientMetadata: ClientMetadataResourceFetch = () =>
  Promise.reject(new Error("no client metadata in this test"));

export type TestAppOptions = {
  tokenEndpoint?: TokenEndpoint;
  google?: GoogleClient;
  queueEmails?: boolean;
  /** Answers calls made with companies' restricted keys. */
  stripeClient?: (apiKey: string) => Stripe;
  /** Our own Stripe account (billing); a real client is never reached. */
  ourStripe?: Stripe;
  billing?: AppDeps["billing"];
  /** Our Stripe App is on in tests unless this is false. */
  stripeApp?: boolean;
  /** Automatic payouts are on in tests unless this is false. */
  automaticPayouts?: boolean;
  /** Managed payouts: off (null) unless a test brings a fake. */
  managedPayouts?: (
    deps: Pick<AppDeps, "db" | "cipher">,
  ) => AppDeps["managedPayouts"];
  /** Turns on companies' own domains, with a fake Cloudflare. */
  customDomains?: AppDeps["customDomains"];
  staffEmails?: string[];
  proxySecret?: string;
  /** Answers repeat tracker reports without the database. */
  sightingGate?: SightingGate;
  /** Answers calls to Paddle's and Polar's APIs. */
  providerFetch?: Fetch;
  /** Turns on Cloudflare Turnstile with these keys. */
  turnstile?: { siteKey: string; secretKey: string };
  /** Who may create a workspace; anyone unless set. */
  workspaceCreation?: AppDeps["workspaceCreation"];
  /** Serves MCP clients' metadata documents (CIMD) to the auth server. */
  fetchClientMetadata?: ClientMetadataResourceFetch;
};

/** Automatic payouts on, managed payouts off, unless a test says. */
const payoutOptions = (
  options: TestAppOptions,
  deps: Pick<AppDeps, "db" | "cipher">,
) => ({
  automaticPayouts: options.automaticPayouts ?? true,
  managedPayouts: options.managedPayouts?.(deps) ?? null,
});

/**
 * The real app over the package's test database: real Better Auth, the job queue,
 * token encryption and signature checks. Only Stripe's network endpoints and
 * email delivery are replaced.
 */
export async function createTestApp(options: TestAppOptions = {}) {
  const url = inject("databaseUrl");
  const database = createDb(url, { maxConnections: 5 });
  // Fail here, clearly, if the test database isn't reachable.
  await database.ping();
  // The app is wired as on Cloudflare: one request-scoped db, opened per
  // request (see worker.ts). Tests' own queries fall back to the pool.
  const scoped = createRequestDatabase({ fallback: database.db });
  const db = scoped.db;
  const boss = createJobQueue(db);

  const sentEmails: RenderedEmail[] = [];
  const tokenEndpoint: TokenEndpoint =
    options.tokenEndpoint ??
    (() => ({ status: 500, body: { error: "unconfigured" } }));
  const oauth = createStripeAppOAuth({
    secretKey: "sk_test_harness",
    installUrl:
      "https://marketplace.stripe.com/oauth/v2/authorize?client_id=ca_test",
    fetchFn: (_url, init) => {
      const { status, body } = tokenEndpoint(
        new URLSearchParams(String(init?.body)),
      );
      return Promise.resolve(Response.json(body, { status }));
    },
  });
  const cipher = createTokenCipher(randomBytes(32).toString("base64"));

  const deps: AppDeps = {
    logger: createLogger("api", "silent"),
    db,
    checkDatabase: createDatabaseProbe(url),
    boss,
    auth: createAuth({
      db,
      secret: SECRET,
      webUrl: WEB_URL,
      google: options.google,
      turnstileSecretKey: options.turnstile?.secretKey,
      workspaceCreation: options.workspaceCreation,
      fetchClientMetadata: options.fetchClientMetadata ?? noClientMetadata,
      mailer: options.queueEmails
        ? createMailer(boss)
        : {
            send: (email) =>
              Promise.resolve(void sentEmails.push(renderEmail(email))),
          },
    }),
    stateSigner: createStateSigner(SECRET),
    cipher,
    hashIp: createIpHasher(SECRET),
    credentialCipher: cipher,
    urls: { web: WEB_URL },
    stripe: {
      client: options.ourStripe ?? createStripeClient("sk_test_harness"),
      livemode: false,
      appEnabled: options.stripeApp ?? true,
      webhookSecret: WEBHOOK_SECRET,
      clientFor: options.stripeClient ?? createStripeClient,
      oauth,
      connections: createConnectionStore({ db, cipher, oauth }),
    },
    providers: {
      clients: providerClients(
        options.providerFetch ??
          (() => Promise.reject(new Error("no provider API in this test"))),
      ),
      webhookBaseUrl: WEB_URL,
    },
    ...payoutOptions(options, { db, cipher }),
    customDomains: options.customDomains ?? null,
    billing: options.billing ?? null,
    staffEmails: new Set(options.staffEmails ?? []),
    proxySecret: options.proxySecret ?? null,
    turnstileSiteKey: options.turnstile?.siteKey ?? null,
    workspaceCreation: options.workspaceCreation ?? { mode: "open" },
    rateLimiter: databaseRateLimiter(db),
    trackerSource: readTrackerSource(),
    sightingGate: options.sightingGate ?? null,
  };

  const app = createApp(deps);
  authOf.set(app, deps.auth);
  const fetch = app.fetch;
  app.fetch = (request, env, context) =>
    scoped.run(database.db, () => fetch(request, env, context));

  return {
    app,
    deps,
    cipher,
    sentEmails,
    databaseUrl: url,
    close: async () => {
      await database.close();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

/** Each test app's auth, so signUp can confirm an email as its code would. */
const authOf = new WeakMap<object, Auth>();

/**
 * Signs up a user through Better Auth, confirms their email with a code as
 * they would from the email, and returns their session cookie.
 */
export async function signUp(
  app: TestApp["app"],
  email: string,
  name = "Test User",
): Promise<string> {
  const headers = { "Content-Type": "application/json", Origin: WEB_URL };
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers,
    body: JSON.stringify({ name, email, password: "correct horse battery" }),
  });
  if (!response.ok) throw new Error(`sign-up failed: ${await response.text()}`);
  return verifyEmail(app, email);
}

/**
 * Confirms an account's email with the code sent to it, which signs its
 * owner in: also how someone claims an account a company made for them.
 */
export async function verifyEmail(
  app: TestApp["app"],
  email: string,
): Promise<string> {
  const headers = { "Content-Type": "application/json", Origin: WEB_URL };
  const auth = authOf.get(app);
  if (!auth) throw new Error("verifyEmail needs an app from createTestApp");
  const otp = await auth.api.createVerificationOTP({
    body: { email, type: "email-verification" },
  });
  const verified = await app.request("/api/auth/email-otp/verify-email", {
    method: "POST",
    headers,
    body: JSON.stringify({ email, otp }),
  });
  if (!verified.ok) {
    throw new Error(`verifying failed: ${await verified.text()}`);
  }
  return sessionCookie(verified);
}

/** Signs up a user and adds them to a workspace with the given role. */
export async function addMember(
  t: TestApp,
  input: { workspaceId: string; email: string; role: "admin" | "member" },
): Promise<string> {
  const cookie = await signUp(t.app, input.email);
  const [added] = await t.deps.db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, input.email));
  if (!added) throw new Error(`no user for ${input.email}`);
  await t.deps.db.insert(member).values({
    id: crypto.randomUUID(),
    organizationId: input.workspaceId,
    userId: added.id,
    role: input.role,
    createdAt: new Date(),
  });
  return cookie;
}

/** Creates a workspace as the signed-in user, who becomes its owner. */
export async function createWorkspace(
  app: TestApp["app"],
  cookie: string,
  slug: string,
) {
  const response = await app.request("/api/auth/organization/create", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      Cookie: cookie,
    },
    body: JSON.stringify({ name: slug, slug }),
  });
  if (!response.ok)
    throw new Error(`workspace creation failed: ${await response.text()}`);
  return z.object({ id: z.string() }).parse(await response.json()).id;
}

/** Turns a response's Set-Cookie headers into a Cookie request header. */
export function sessionCookie(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}
