import {
  billingEnv,
  checkStripeInstall,
  stripeAppEnv,
  stripeInstallEnv,
} from "@dop/stripe";
import { z } from "zod";

/** Optional, where an empty value (as hosts store a cleared one) means unset. */
const optionalValue = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

/** "true" or "false", as env files hold it; anything else is refused. */
const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

/** Comma-separated emails, as a set of lower-case addresses. */
const emailList = (name: string) =>
  z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.email(`${name} lists email addresses`)))
    .transform((emails) => new Set(emails));

const CUSTOM_DOMAIN_SETTINGS = [
  "CUSTOM_DOMAINS_ZONE_ID",
  "CUSTOM_DOMAINS_API_TOKEN",
  "CUSTOM_DOMAINS_CNAME_TARGET",
  "CUSTOM_DOMAINS_WORKER",
] as const;

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().positive().default(3001),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z.url(),

    /**
     * The dashboard's origin. Browsers reach this API through it, so it is the
     * public address for auth cookies, email links and OAuth redirects.
     */
    WEB_URL: z
      .url()
      // Just the origin: a stray trailing slash would break trusted origins
      // and double up in links.
      .transform((url) => new URL(url).origin),
    /**
     * Where Paddle and Polar send webhooks: the API's public origin.
     * Defaults to WEB_URL, which serves the API's paths; set it to a
     * tunnel's address to receive their sandbox events locally.
     */
    WEBHOOK_BASE_URL: optionalValue.pipe(
      z
        .url()
        .transform((url) => new URL(url).origin)
        .optional(),
    ),
    /** Signs sessions and OAuth state. 32+ random characters. */
    BETTER_AUTH_SECRET: z.string().min(32),
    /** 32 random bytes, base64: encrypts Stripe tokens at rest. */
    TOKEN_ENCRYPTION_KEY: z.string().min(1),

    /** Our Stripe account and app; optional when self-hosted. */
    ...stripeInstallEnv,
    ...stripeAppEnv,

    /**
     * Google sign-in, from a Google Cloud OAuth client (see
     * docs/google-sign-in.md). Set both or neither; without them the
     * dashboard offers email and password only.
     */
    GOOGLE_CLIENT_ID: optionalValue,
    GOOGLE_CLIENT_SECRET: optionalValue,

    /**
     * Companies' own domains for their sign-up pages (docs/custom-domains.md):
     * the Cloudflare zone they're added to as custom hostnames, a token
     * that may add them and Worker routes, the hostname their CNAME points
     * at, and the dashboard Worker's name. Set all four or none; without
     * them the dashboard doesn't offer own domains.
     */
    CUSTOM_DOMAINS_ZONE_ID: optionalValue,
    CUSTOM_DOMAINS_API_TOKEN: optionalValue,
    CUSTOM_DOMAINS_CNAME_TARGET: optionalValue,
    CUSTOM_DOMAINS_WORKER: optionalValue,

    /**
     * Sending payouts through a company's own PayPal account
     * (docs/payouts.md). Off unless set: the dashboard then offers only
     * payout files, and nothing can be connected. Set the worker's too.
     */
    AUTOMATIC_PAYOUTS: z.enum(["on", "off"]).default("off"),

    /**
     * Managed payouts, the hosted service that pays promoters for the
     * company (docs/payouts.md). Off unless set, and only offered where the
     * build carries the service's package; its secret key is the
     * service's own. Set the worker's too.
     */
    MANAGED_PAYOUTS: z.enum(["on", "off"]).default("off"),
    MANAGED_PAYOUTS_SECRET_KEY: optionalValue,

    /**
     * Cloudflare Turnstile, against bots on sign-up, sign-in and password
     * reset. Set both or neither; without them the forms show no check.
     */
    TURNSTILE_SITE_KEY: optionalValue,
    TURNSTILE_SECRET_KEY: optionalValue,

    /**
     * Our billing of workspaces: the default terms. Staff can save newer
     * terms from the dashboard; billing needs BILLING_WEBHOOK_SECRET either
     * way.
     */
    ...billingEnv,
    /** Signing secret of the webhook endpoint for our own account's events. */
    BILLING_WEBHOOK_SECRET: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().startsWith("whsec_").optional(),
    ),
    /**
     * Shared with the dashboard (its PROXY_SECRET), which passes on each
     * visitor's IP: rate limits and click tracking trust that IP only with
     * this secret. Required in production.
     */
    /**
     * Where visitors' IPs come from: the dashboard's proxy where the API runs
     * on Node, or Cloudflare itself (cloudflare.ts sets this).
     */
    CLIENT_IP_SOURCE: z.enum(["proxy", "cloudflare"]).default("proxy"),
    PROXY_SECRET: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().min(32, "Use 32+ random characters").optional(),
    ),
    /**
     * A self-hosted install: our own billing of workspaces and the staff
     * pages that set its terms stay off, whatever their variables say.
     */
    SELF_HOSTED: flag,
    /**
     * Day One Partner staff, comma-separated emails: they can change the
     * billing terms. Their accounts must have a verified email.
     */
    STAFF_EMAILS: emailList("STAFF_EMAILS"),
    /**
     * Who may create a workspace. first-only: whoever does so first, then
     * nobody. allowlist: the emails in WORKSPACE_CREATION_ALLOWLIST. open:
     * anyone who signs up. Unset means first-only on a self-hosted install
     * and open otherwise (auth/workspace-creation.ts).
     */
    WORKSPACE_CREATION: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.enum(["first-only", "allowlist", "open"]).optional(),
    ),
    WORKSPACE_CREATION_ALLOWLIST: emailList("WORKSPACE_CREATION_ALLOWLIST"),
  })
  .refine(
    (env) =>
      env.WORKSPACE_CREATION !== "allowlist" ||
      env.WORKSPACE_CREATION_ALLOWLIST.size > 0,
    {
      message:
        "List at least one email in WORKSPACE_CREATION_ALLOWLIST when WORKSPACE_CREATION is allowlist",
      path: ["WORKSPACE_CREATION_ALLOWLIST"],
    },
  )
  .refine(
    (env) =>
      env.NODE_ENV !== "production" ||
      env.CLIENT_IP_SOURCE === "cloudflare" ||
      env.PROXY_SECRET,
    {
      message:
        "Set PROXY_SECRET (the same value as the dashboard's) in production, or sign-in rate limits can't tell visitors apart",
      path: ["PROXY_SECRET"],
    },
  )
  .refine(
    (env) =>
      env.SELF_HOSTED || !env.BILLING_PRICE_ID || env.BILLING_WEBHOOK_SECRET,
    {
      message: "Set BILLING_WEBHOOK_SECRET when billing is on",
      path: ["BILLING_WEBHOOK_SECRET"],
    },
  )
  .refine(
    (env) =>
      Boolean(env.TURNSTILE_SITE_KEY) === Boolean(env.TURNSTILE_SECRET_KEY),
    {
      message:
        "Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither",
      path: ["TURNSTILE_SECRET_KEY"],
    },
  )
  .refine(
    (env) =>
      new Set(CUSTOM_DOMAIN_SETTINGS.map((name) => Boolean(env[name]))).size ===
      1,
    {
      message: `Set all of ${CUSTOM_DOMAIN_SETTINGS.join(", ")}, or none`,
      path: ["CUSTOM_DOMAINS_ZONE_ID"],
    },
  )
  .refine(
    (env) =>
      Boolean(env.GOOGLE_CLIENT_ID) === Boolean(env.GOOGLE_CLIENT_SECRET),
    {
      message: "Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither",
      path: ["GOOGLE_CLIENT_SECRET"],
    },
  )
  .superRefine(
    checkStripeInstall([
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "STRIPE_APP_INSTALL_URL",
    ]),
  );

export type Env = z.infer<typeof envSchema>;

/** Fails fast at boot, listing every missing or malformed variable at once. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
