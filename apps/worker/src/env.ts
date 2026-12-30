import { billingEnv, checkStripeInstall, stripeInstallEnv } from "@dop/stripe";
import { z } from "zod";

const optionalValue = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

/** "true" or "false", as env files hold it; anything else is refused. */
const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z.url(),
    /** Decrypts restricted keys to fetch their accounts' events; same as the API's. */
    TOKEN_ENCRYPTION_KEY: z.string().min(1),
    /**
     * The API's values. The key refreshes Stripe App tokens for the daily
     * check; optional when self-hosted.
     */
    ...stripeInstallEnv,
    /** The dashboard's origin, for links in notification emails; the API's value. */
    WEB_URL: z.url(),
    /**
     * encharge: Encharge's API. smtp: any SMTP server (SMTP_URL), only where
     * the worker runs on Node. preview: saved to local files, never sent.
     */
    EMAIL_TRANSPORT: z
      .enum(["encharge", "smtp", "preview"])
      .default("encharge"),
    ENCHARGE_API_KEY: optionalValue,
    /** smtp://user:pass@host:587, or smtps:// for TLS from the start. */
    SMTP_URL: optionalValue.pipe(
      z
        .url()
        .refine((url) => /^smtps?:\/\//.test(url), "An smtp:// or smtps:// URL")
        .optional(),
    ),
    EMAIL_FROM_ADDRESS: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.email().optional(),
    ),
    EMAIL_FROM_NAME: z.string().min(1).default("Day 1 Partner"),
    /** Our billing of workspaces; off unless BILLING_PRICE_ID is set. */
    ...billingEnv,
    /**
     * A self-hosted install: our own billing of workspaces stays off,
     * whatever the billing variables say.
     */
    SELF_HOSTED: flag,
    /**
     * Sending payouts through a company's own PayPal account, as the API's
     * setting of the same name: off, the worker sends nothing and runs no
     * schedule, and payouts asked to be sent go back to be paid by hand.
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
  })
  .superRefine(checkStripeInstall(["STRIPE_SECRET_KEY"]))
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && env.EMAIL_TRANSPORT === "preview") {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_TRANSPORT"],
        message: "Production email requires Encharge or SMTP",
      });
    }
    if (env.EMAIL_TRANSPORT === "smtp") {
      for (const key of ["SMTP_URL", "EMAIL_FROM_ADDRESS"] as const) {
        if (!env[key])
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `Set ${key} for SMTP delivery`,
          });
      }
    }
    if (env.EMAIL_TRANSPORT === "encharge") {
      for (const key of ["ENCHARGE_API_KEY", "EMAIL_FROM_ADDRESS"] as const) {
        if (!env[key])
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `Set ${key} for Encharge delivery`,
          });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/** Fails fast at boot, listing every missing or malformed variable at once. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
