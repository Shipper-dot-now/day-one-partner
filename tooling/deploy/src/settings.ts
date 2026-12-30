import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

/** A Worker setting: secrets stay redacted, so Cloudflare stores them as secrets. */
type Setting = string | Redacted.Redacted<string>;

type Wanted = { name: string; secret: boolean; optional: boolean };

/** One setting; an optional one that's empty comes back undefined. */
const readSetting = ({ name, secret, optional }: Wanted) =>
  Effect.gen(function* () {
    if (!optional) {
      return secret ? yield* Config.Redacted(name) : yield* Config.String(name);
    }
    const value: Setting = secret
      ? yield* Config.Redacted(name).pipe(Config.withDefault(Redacted.make("")))
      : yield* Config.String(name).pipe(Config.withDefault(""));
    const text = typeof value === "string" ? value : Redacted.value(value);
    return text.trim() ? value : undefined;
  });

/**
 * Reads a Worker's settings from the stage's env file. Required ones fail
 * the deploy when missing; optional ones are left out when empty, so the
 * app sees them unset.
 */
export const settings = (names: {
  secrets?: readonly string[];
  optionalSecrets?: readonly string[];
  text?: readonly string[];
  optionalText?: readonly string[];
}) =>
  Effect.gen(function* () {
    const wanted = (
      list: readonly string[] | undefined,
      secret: boolean,
      optional: boolean,
    ) => (list ?? []).map((name) => ({ name, secret, optional }));
    const values: Record<string, Setting> = {};
    for (const setting of [
      ...wanted(names.secrets, true, false),
      ...wanted(names.text, false, false),
      ...wanted(names.optionalSecrets, true, true),
      ...wanted(names.optionalText, false, true),
    ]) {
      const value = yield* readSetting(setting);
      if (value !== undefined) values[setting.name] = value;
    }
    return values;
  });

/**
 * Neon, as Hyperdrive's origin: its direct connection string (not the
 * -pooler one; Hyperdrive does the pooling). The same value the
 * migrations use.
 */
export const neonOrigin = Effect.gen(function* () {
  const url = new URL(
    Redacted.value(yield* Config.Redacted("DATABASE_URL_DIRECT")),
  );
  return {
    scheme: "postgres" as const,
    host: url.hostname,
    port: Number(url.port || 5432),
    database: url.pathname.slice(1),
    user: decodeURIComponent(url.username),
    password: Redacted.make(decodeURIComponent(url.password)),
  };
});

/** Our billing of workspaces; the API and worker must agree on them. */
const BILLING = [
  "BILLING_PRICE_ID",
  "BILLING_MODEL",
  "BILLING_FREE_UP_TO_USD",
  "BILLING_RATE_PERCENT",
  "BILLING_MONTHLY_FEE_USD",
  "BILLING_USAGE_BASIS",
] as const;

/** The API Worker's own settings (apps/api/src/env.ts). */
export const API_SETTINGS = {
  secrets: [
    "BETTER_AUTH_SECRET",
    "TOKEN_ENCRYPTION_KEY",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
  ],
  text: ["STRIPE_APP_INSTALL_URL"],
  optionalSecrets: [
    "GOOGLE_CLIENT_SECRET",
    "BILLING_WEBHOOK_SECRET",
    "TURNSTILE_SECRET_KEY",
    "CUSTOM_DOMAINS_API_TOKEN",
    "MANAGED_PAYOUTS_SECRET_KEY",
  ],
  optionalText: [
    "GOOGLE_CLIENT_ID",
    "STAFF_EMAILS",
    "TURNSTILE_SITE_KEY",
    "AUTOMATIC_PAYOUTS",
    "MANAGED_PAYOUTS",
    "CUSTOM_DOMAINS_ZONE_ID",
    "CUSTOM_DOMAINS_CNAME_TARGET",
    ...BILLING,
  ],
};

/** The job worker's own settings (apps/worker/src/env.ts). */
export const WORKER_SETTINGS = {
  secrets: ["TOKEN_ENCRYPTION_KEY", "STRIPE_SECRET_KEY", "ENCHARGE_API_KEY"],
  text: ["EMAIL_FROM_ADDRESS"],
  optionalSecrets: ["MANAGED_PAYOUTS_SECRET_KEY"],
  optionalText: [
    "EMAIL_FROM_NAME",
    "AUTOMATIC_PAYOUTS",
    "MANAGED_PAYOUTS",
    ...BILLING,
  ],
};
