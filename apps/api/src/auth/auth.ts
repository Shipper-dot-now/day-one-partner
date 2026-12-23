import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import type { Database, RateLimiter } from "@dop/db";
import { authTables } from "@dop/db";
import type { Mailer } from "@dop/email";
import type { Logger } from "@dop/logger";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { captcha, emailOTP, organization } from "better-auth/plugins";
import { agentOAuthPlugins } from "./agent-oauth.ts";
import { authLogger } from "./auth-logger.ts";
import { claimUnconfirmedAccount } from "./claim-unconfirmed.ts";
import {
  AUTH_LINK_SECONDS,
  INVITATION_SECONDS,
  invitationEmail,
  passwordResetEmail,
  VERIFICATION_CODE_SECONDS,
  verificationCodeEmail,
} from "./emails.ts";
import { validateProfileUpdate } from "./profile-update.ts";
import { requiredEmailDelivery } from "./required-email.ts";
import {
  firstWorkspaceId,
  type WorkspaceCreation,
  workspaceCreationRefusal,
} from "./workspace-creation.ts";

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
  /**
   * Counts the limits whatever NODE_ENV says, so an install that forgot
   * NODE_ENV=production isn't left without sign-in limits.
   */
  enforceRateLimits?: boolean | undefined;
  /** Turns on Cloudflare Turnstile for sign-up, sign-in and password reset. */
  turnstileSecretKey?: string | undefined;
  /** Who may create a workspace; anyone with a confirmed email when unset. */
  workspaceCreation?: WorkspaceCreation | undefined;
  /** Where Better Auth's own log lines go; the console when unset. */
  logger?: Logger | undefined;
  /**
   * Reads an MCP client's metadata document when it signs in by URL
   * (client-metadata-fetch.ts): each host passes one fit for its network.
   */
  fetchClientMetadata: ClientMetadataResourceFetch;
};

export type GoogleClient = { clientId: string; clientSecret: string };

/** The sign-in methods besides email and password that are switched on. */
export type SocialProvider = "google";

/**
 * Users sign in with email and password, or with Google when it's
 * configured. A Google sign-in joins an existing account with the same
 * email once Google has verified it. When our side never confirmed the
 * email (a promoter imported from another platform, say), any password on
 * the account is removed first (claim-unconfirmed.ts), so nobody can
 * pre-register someone else's address and keep a way into their account.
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
  enforceRateLimits,
  turnstileSecretKey,
  workspaceCreation,
  logger,
  fetchClientMetadata,
}: AuthDeps) {
  return betterAuth({
    appName: "Day One Partner",
    ...(logger ? { logger: authLogger(logger) } : {}),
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
      // No session until the email is confirmed with the code we send it.
      requireEmailVerification: true,
      minPasswordLength: 10,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: AUTH_LINK_SECONDS,
      sendResetPassword: passwordResetEmail({ db, mailer }),
    },
    socialProviders: google
      ? { google: { ...google, prompt: "select_account" } }
      : {},
    account: {
      encryptOAuthTokens: true,
      // Google proves the address, so an account we never confirmed can be
      // claimed; claimUnconfirmedAccount clears its unproven password first.
      accountLinking: { requireLocalEmailVerified: false },
    },
    databaseHooks: {
      account: { create: { before: claimUnconfirmedAccount(db) } },
    },
    ...(rateLimiter
      ? {
          rateLimit: {
            ...(enforceRateLimits ? { enabled: true } : {}),
            customStorage: rateLimiter,
            // Anyone may register an agent (agent-oauth.ts); few need to.
            customRules: { "/oauth2/register": { window: 60, max: 10 } },
          },
        }
      : {}),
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
    // A 6-digit code, emailed on sign-up and on signing in unconfirmed;
    // entering it confirms the email and signs the person in.
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
    },
    // The email-code plugin's other flows (passwordless sign-in, resetting a
    // password or changing email by code) aren't offered: they'd skip the
    // password, Turnstile and the rules above.
    disabledPaths: [
      // The JWT plugin's session-to-JWT exchange: agents get tokens through
      // OAuth (agent-oauth.ts), and nothing else needs one.
      "/token",
      "/sign-in/email-otp",
      "/email-otp/request-password-reset",
      "/forget-password/email-otp",
      "/email-otp/reset-password",
      "/email-otp/request-email-change",
      "/email-otp/change-email",
    ],
    plugins: [
      requiredEmailDelivery,
      emailOTP({
        overrideDefaultEmailVerification: true,
        otpLength: 6,
        expiresIn: VERIFICATION_CODE_SECONDS,
        allowedAttempts: 5,
        // A leaked database can't be used to confirm someone's email.
        storeOTP: "hashed",
        sendVerificationOTP: verificationCodeEmail({ db, mailer, webUrl }),
      }),
      organization({
        creatorRole: "owner",
        ...workspaceCreationOptions(db, secret, workspaceCreation),
        // A workspace holds money records that must outlive it; deleting one
        // would half-fail on them and orphan the rest. Not offered.
        disableOrganizationDeletion: true,
        invitationExpiresIn: INVITATION_SECONDS,
        sendInvitationEmail: invitationEmail(mailer, webUrl),
      }),
      ...agentOAuthPlugins(webUrl, fetchClientMetadata),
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

const INVITABLE_ROLES = new Set(["owner", "admin", "member"]);

/** Who may create a workspace, the only way one is ever made. */
function workspaceCreationOptions(
  db: Database,
  secret: string,
  rule: WorkspaceCreation = { mode: "open" },
) {
  return {
    // Workspace owners get billing and payout emails: only a confirmed
    // address can create one.
    allowUserToCreateOrganization: async (user: {
      email: string;
      emailVerified: boolean;
    }) => {
      if (!user.emailVerified) return false;
      const refusal = await workspaceCreationRefusal(db, rule, user.email);
      if (refusal) throw new APIError("FORBIDDEN", { message: refusal });
      return true;
    },
    organizationHooks: {
      beforeCreateOrganization: () =>
        Promise.resolve(
          rule.mode === "first-only"
            ? { data: { id: firstWorkspaceId(secret) } }
            : undefined,
        ),
      // Better Auth also takes lists and stray spaces ("admin, owner"),
      // which slip past its check that only owners invite owners.
      beforeCreateInvitation: ({
        invitation,
      }: {
        invitation: { role: string };
      }) =>
        INVITABLE_ROLES.has(invitation.role)
          ? Promise.resolve()
          : Promise.reject(
              new APIError("BAD_REQUEST", { message: "Pick one role." }),
            ),
    },
  };
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = Auth["$Infer"]["Session"];

export function socialProvidersOf(auth: Auth): SocialProvider[] {
  return auth.options.socialProviders?.google ? ["google"] : [];
}
