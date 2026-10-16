import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { Database } from "@dop/db";
import { authTables } from "@dop/db";
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import type { Mailer } from "../mailer.ts";

export type AuthDeps = {
  db: Database;
  secret: string;
  /**
   * The dashboard's origin. Browsers reach the API through it (the dashboard
   * proxies /api/auth and /v1), so session cookies are first-party: Safari
   * blocks cookies set by an API on another domain.
   */
  webUrl: string;
  mailer: Mailer;
  /** Enables "Continue with Google" when set. */
  google?: GoogleClient | undefined;
};

export type GoogleClient = { clientId: string; clientSecret: string };

/** The sign-in methods besides email and password that are switched on. */
export type SocialProvider = "google";

/**
 * Users sign in with email and password, or with Google when it's
 * configured. A Google sign-in joins an existing account only when both
 * sides have verified the email (Better Auth's default), so nobody can
 * pre-register someone else's address and inherit their Google login.
 *
 * Every company is a Better Auth
 * organization, which this codebase calls a workspace: members hold the
 * owner, admin or member role, and every tenant-owned table references it.
 */
export function createAuth({ db, secret, webUrl, mailer, google }: AuthDeps) {
  return betterAuth({
    appName: "Day One Partner",
    secret,
    baseURL: webUrl,
    basePath: "/api/auth",
    trustedOrigins: [webUrl],
    database: drizzleAdapter(db, { provider: "pg", schema: authTables }),
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    socialProviders: google
      ? { google: { ...google, prompt: "select_account" } }
      : {},
    account: { encryptOAuthTokens: true },
    // Better Auth skips its origin and callback-URL checks when
    // NODE_ENV=test; keep them on so tests exercise what production runs.
    advanced: { disableOriginCheck: false },
    // A failed Google sign-in lands back on our sign-in page with ?error=,
    // not on Better Auth's bare error page.
    onAPIError: { errorURL: `${webUrl}/sign-in` },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: ({ user, url }) =>
        mailer.send({
          to: user.email,
          subject: "Verify your email for Day One Partner",
          text: `Confirm your email address: ${url}`,
        }),
    },
    plugins: [
      organization({
        creatorRole: "owner",
        sendInvitationEmail: ({ email, organization: workspace, id }) =>
          mailer.send({
            to: email,
            subject: `Join ${workspace.name} on Day One Partner`,
            text: `You've been invited to ${workspace.name}: ${webUrl}/invitations/${id}`,
          }),
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = Auth["$Infer"]["Session"];

export function socialProvidersOf(auth: Auth): SocialProvider[] {
  return auth.options.socialProviders?.google ? ["google"] : [];
}
