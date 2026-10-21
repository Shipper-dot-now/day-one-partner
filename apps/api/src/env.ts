import { billingEnv } from "@dop/stripe";
import { z } from "zod";

/** Optional, where an empty value (as hosts store a cleared one) means unset. */
const optionalValue = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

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
    /** Unpooled endpoint for pg-boss's schema setup; defaults to DATABASE_URL. */
    DATABASE_URL_DIRECT: z.url().optional(),

    /**
     * The dashboard's origin. Browsers reach this API through it, so it is the
     * public address for auth cookies, email links and OAuth redirects.
     */
    WEB_URL: z.url(),
    /** Signs sessions and OAuth state. 32+ random characters. */
    BETTER_AUTH_SECRET: z.string().min(32),
    /** 32 random bytes, base64: encrypts Stripe tokens at rest. */
    TOKEN_ENCRYPTION_KEY: z.string().min(1),

    /** Our Stripe App developer account; its mode decides live or test. */
    STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_/),
    /** Signing secret of the Connect webhook endpoint for installed accounts. */
    STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),
    /** The Stripe App's OAuth install link, as shown in its Stripe dashboard. */
    STRIPE_APP_INSTALL_URL: z.url(),

    /**
     * Google sign-in, from a Google Cloud OAuth client (see
     * docs/google-sign-in.md). Set both or neither; without them the
     * dashboard offers email and password only.
     */
    GOOGLE_CLIENT_ID: optionalValue,
    GOOGLE_CLIENT_SECRET: optionalValue,

    /** Our billing of workspaces; off unless BILLING_PRICE_ID is set. */
    ...billingEnv,
    /** Signing secret of the webhook endpoint for our own account's events. */
    BILLING_WEBHOOK_SECRET: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().startsWith("whsec_").optional(),
    ),
  })
  .refine((env) => !env.BILLING_PRICE_ID || env.BILLING_WEBHOOK_SECRET, {
    message: "Set BILLING_WEBHOOK_SECRET when billing is on",
    path: ["BILLING_WEBHOOK_SECRET"],
  })
  .refine(
    (env) =>
      Boolean(env.GOOGLE_CLIENT_ID) === Boolean(env.GOOGLE_CLIENT_SECRET),
    {
      message: "Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither",
      path: ["GOOGLE_CLIENT_SECRET"],
    },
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
