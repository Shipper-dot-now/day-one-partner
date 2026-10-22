import { billingEnv } from "@dop/stripe";
import { z } from "zod";

const optionalValue = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z.url(),
    /** Unpooled endpoint: pg-boss holds long-lived connections. */
    DATABASE_URL_DIRECT: z.url().optional(),
    /** Decrypts restricted keys to fetch their accounts' events; same as the API's. */
    TOKEN_ENCRYPTION_KEY: z.string().min(1),
    /** Refreshes Stripe App tokens for the daily check; the API's value. */
    STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_/),
    /** The dashboard's origin, for links in notification emails; the API's value. */
    WEB_URL: z.url(),
    EMAIL_TRANSPORT: z.enum(["encharge", "preview"]).default("encharge"),
    ENCHARGE_API_KEY: optionalValue,
    EMAIL_FROM_ADDRESS: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.email().optional(),
    ),
    EMAIL_FROM_NAME: z.string().min(1).default("Day One Partner"),
    /** Our billing of workspaces; off unless BILLING_PRICE_ID is set. */
    ...billingEnv,
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && env.EMAIL_TRANSPORT === "preview") {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_TRANSPORT"],
        message: "Production email requires Encharge",
      });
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
