import { z } from "zod";

const envSchema = z.object({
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
