import { z } from "zod";
import { isLiveKey } from "./client.ts";

/** An empty value (as hosts store a cleared one) means unset. */
const blankAsUnset = (value: unknown) => (value === "" ? undefined : value);

/** What earlier versions of .env.example carried so everything could start. */
const PLACEHOLDER = "replace_me";

/**
 * The install's own Stripe settings, shared by the API's and worker's env.
 * The hosted service needs its secret key; a self-hosted install doesn't,
 * because companies connect with restricted keys of their own.
 */
export const stripeInstallEnv = {
  /** The Stripe App's developer account; its mode is the install's mode. */
  STRIPE_SECRET_KEY: z.preprocess(
    blankAsUnset,
    z
      .string()
      .regex(/^(sk|rk)_(test|live)_/, "A Stripe key, like sk_test_…")
      .optional(),
  ),
  /**
   * Whether companies connect test or live Stripe accounts. Unset, the
   * secret key's mode decides, and without a key it's test.
   */
  STRIPE_MODE: z.preprocess(blankAsUnset, z.enum(["test", "live"]).optional()),
  /**
   * Whether companies can connect through a Stripe App. On by default for
   * the hosted service, off for a self-hosted install, which needs an app
   * of its own for it (docs/stripe-app.md).
   */
  STRIPE_APP_ENABLED: z.preprocess(
    blankAsUnset,
    z.enum(["true", "false"]).optional(),
  ),
};

/** The API also receives the Stripe App's installs and events. */
export const stripeAppEnv = {
  /** Signing secret of the Connect webhook endpoint for installed accounts. */
  STRIPE_WEBHOOK_SECRET: z.preprocess(
    blankAsUnset,
    z.string().startsWith("whsec_").optional(),
  ),
  /** The Stripe App's OAuth install link, as shown in its Stripe dashboard. */
  STRIPE_APP_INSTALL_URL: z.preprocess(blankAsUnset, z.url().optional()),
};

export type StripeInstallEnv = z.infer<z.ZodObject<typeof stripeInstallEnv>> &
  Partial<z.infer<z.ZodObject<typeof stripeAppEnv>>> & { SELF_HOSTED: boolean };

export type StripeInstall = {
  livemode: boolean;
  /** Whether the Stripe App's install, OAuth and webhook routes are on. */
  appEnabled: boolean;
  secretKey: string | undefined;
  webhookSecret: string | undefined;
  installUrl: string | undefined;
};

/** The settings as the app uses them, with the defaults worked out. */
export function stripeInstall(env: StripeInstallEnv): StripeInstall {
  // A self-hosted install may still carry the old placeholders: not a key.
  const real = (value: string | undefined) =>
    env.SELF_HOSTED && value?.includes(PLACEHOLDER) ? undefined : value;
  const secretKey = real(env.STRIPE_SECRET_KEY);
  const keyIsLive = secretKey !== undefined && isLiveKey(secretKey);
  return {
    livemode: env.STRIPE_MODE ? env.STRIPE_MODE === "live" : keyIsLive,
    appEnabled: env.STRIPE_APP_ENABLED
      ? env.STRIPE_APP_ENABLED === "true"
      : !env.SELF_HOSTED,
    secretKey,
    webhookSecret: real(env.STRIPE_WEBHOOK_SECRET),
    installUrl: real(env.STRIPE_APP_INSTALL_URL),
  };
}

type RequiredSetting =
  | "STRIPE_SECRET_KEY"
  | "STRIPE_WEBHOOK_SECRET"
  | "STRIPE_APP_INSTALL_URL";

type Issue = { code: "custom"; path: string[]; message: string };

/**
 * Refuses to boot without the settings this install needs, or with a mode
 * its key contradicts. `required` is what the hosted service, or a
 * self-hosted install with its own Stripe App, can't run without.
 */
export function checkStripeInstall(required: readonly RequiredSetting[]) {
  return (env: StripeInstallEnv, ctx: { addIssue: (issue: Issue) => void }) => {
    const install = stripeInstall(env);
    if (!env.SELF_HOSTED || install.appEnabled) {
      const when = env.SELF_HOSTED ? " when STRIPE_APP_ENABLED=true" : "";
      for (const name of missingSettings(install, required)) {
        ctx.addIssue({
          code: "custom",
          path: [name],
          message: `Set ${name}${when}`,
        });
      }
    }
    const conflict = modeConflict(install);
    if (conflict)
      ctx.addIssue({
        code: "custom",
        path: ["STRIPE_MODE"],
        message: conflict,
      });
  };
}

function missingSettings(
  install: StripeInstall,
  required: readonly RequiredSetting[],
) {
  const values: Record<RequiredSetting, string | undefined> = {
    STRIPE_SECRET_KEY: install.secretKey,
    STRIPE_WEBHOOK_SECRET: install.webhookSecret,
    STRIPE_APP_INSTALL_URL: install.installUrl,
  };
  return required.filter((name) => !values[name]);
}

/** Only an explicit STRIPE_MODE can differ from the key's own mode. */
function modeConflict({ secretKey, livemode }: StripeInstall) {
  if (!secretKey || isLiveKey(secretKey) === livemode) return null;
  const [mode, keyMode] = livemode ? ["live", "test"] : ["test", "live"];
  return `STRIPE_MODE=${mode} but STRIPE_SECRET_KEY is a ${keyMode} key: make them match`;
}
