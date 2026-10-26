import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { Database, RateLimiter } from "@dop/db";
import { authTables } from "@dop/db";
import type { Mailer } from "@dop/email";
import { betterAuth } from "better-auth";
import { captcha, organization } from "better-auth/plugins";
import {
  AUTH_LINK_SECONDS,
  INVITATION_SECONDS,
  invitationEmail,
  passwordResetEmail,
  verificationEmail,
} from "./emails.ts";
import { validateProfileUpdate } from "./profile-update.ts";
import { requiredEmailDelivery } from "./required-email.ts";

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
  /**
   * Where sign-in rate limits are counted, shared by every server; Better
   * Auth's own in-memory count when unset. Better Auth turns the limits on
   * only when NODE_ENV is production.
   */
  rateLimiter?: RateLimiter | undefined;
  /** Turns on Cloudflare Turnstile for sign-up, sign-in and password reset. */
  turnstileSecretKey?: string | undefined;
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
export function createAuth({
  db,
  secret,
  webUrl,
  mailer,
  google,
  rateLimiter,
  turnstileSecretKey,
}: AuthDeps) {
  return betterAuth({
    appName: "Day One Partner",
    secret,
    baseURL: webUrl,
    basePath: "/api/auth",
    trustedOrigins: [webUrl],
    // Multi-step changes (accepting an invitation, removing a member) must
    // land whole or not at all.
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: authTables,
      transaction: true,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: AUTH_LINK_SECONDS,
      sendResetPassword: passwordResetEmail({ db, mailer }),
    },
    socialProviders: google
      ? { google: { ...google, prompt: "select_account" } }
      : {},
    account: { encryptOAuthTokens: true },
    ...(rateLimiter ? { rateLimit: { customStorage: rateLimiter } } : {}),
    user: { changeEmail: { enabled: false } },
    hooks: { before: validateProfileUpdate },
    advanced: {
      // Better Auth skips its origin and callback-URL checks when
      // NODE_ENV=test; keep them on so tests exercise what production runs.
      disableOriginCheck: false,
      // Rate limits and sessions' IPs use only the visitor IP the dashboard
      // vouched for (middleware/client-ip.ts), never a forwarded header a
      // caller could write.
      ipAddress: { ipAddressHeaders: ["x-dop-client-ip"] },
    },
    // A failed Google sign-in lands back on our sign-in page with ?error=,
    // not on Better Auth's bare error page.
    onAPIError: { errorURL: `${webUrl}/sign-in` },
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: AUTH_LINK_SECONDS,
      sendVerificationEmail: verificationEmail(mailer),
    },
    plugins: [
      requiredEmailDelivery,
      organization({
        creatorRole: "owner",
        // A workspace holds money records that must outlive it; deleting one
        // would half-fail on them and orphan the rest. Not offered.
        disableOrganizationDeletion: true,
        invitationExpiresIn: INVITATION_SECONDS,
        sendInvitationEmail: invitationEmail(mailer, webUrl),
      }),
      // Checks the token the dashboard's Turnstile widget sends with
      // sign-up, sign-in and password-reset requests (Better Auth's defaults).
      ...(turnstileSecretKey
        ? [
            captcha({
              provider: "cloudflare-turnstile",
              secretKey: turnstileSecretKey,
            }),
          ]
        : []),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = Auth["$Infer"]["Session"];

export function socialProvidersOf(auth: Auth): SocialProvider[] {
  return auth.options.socialProviders?.google ? ["google"] : [];
}
