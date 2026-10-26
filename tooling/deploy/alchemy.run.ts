import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Effect from "effect/Effect";
import { unstable_readConfig } from "wrangler";
import { BILLING, neonOrigin, settings } from "./src/settings.ts";
import { dashboardUrl, isProduction, nameFor, repoPath } from "./src/stages.ts";

// Day One Partner on Cloudflare, one stage at a time: `production`,
// `staging`, and `pr-<n>` previews. Each stage gets its own Workers, queue,
// KV namespace and Hyperdrive config; its database is Neon (production's
// project, staging's, or a PR's branch of staging). See docs/deploying.md.
//
// This deploys bundles built beforehand (`pnpm build:cloudflare`): each
// app's wrangler.jsonc stays the source of its runtime settings, and the
// same bundles are what the workerd tests run.

const wranglerConfig = (app: string) =>
  unstable_readConfig({ config: repoPath(`apps/${app}/wrangler.jsonc`) });

const bundle = (app: string) => ({
  main: repoPath(`apps/${app}/dist/cloudflare.js`),
  bundle: false,
  compatibility: { date: wranglerConfig(app).compatibility_date },
});

/** Settings every backend Worker reads, besides its own. */
const common = (webUrl: string) =>
  Effect.gen(function* () {
    return {
      NODE_ENV: "production",
      WEB_URL: webUrl,
      ...(yield* settings({ optionalText: ["LOG_LEVEL"] })),
    };
  });

export default Alchemy.Stack(
  "dop",
  {
    providers: Cloudflare.providers(),
    // Shared by every machine and CI: an `alchemy-state-store` Worker on
    // the account (one-time `pnpm alchemy cloudflare bootstrap`).
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    const production = isProduction(stage);
    // Production's resources outlive a `destroy`; every other stage's go.
    const keep = Alchemy.RemovalPolicy.retain(production);
    const webUrl = yield* dashboardUrl(stage);
    const shared = yield* common(webUrl);

    const database = yield* Cloudflare.Hyperdrive.Connection("Database", {
      name: nameFor("dop-neon", stage),
      origin: yield* neonOrigin,
      // The app reads its own writes, and money must never be stale.
      caching: { disabled: true },
    }).pipe(keep);
    const jobs = yield* Cloudflare.Queues.Queue("Jobs", {
      name: nameFor("dop-jobs", stage),
    }).pipe(keep);
    const deadJobs = yield* Cloudflare.Queues.Queue("DeadJobs", {
      name: nameFor("dop-jobs-dead", stage),
    }).pipe(keep);
    const state = yield* Cloudflare.KV.Namespace("State", {
      title: nameFor("dop-state", stage),
    }).pipe(keep);

    const api = yield* Cloudflare.Worker("Api", {
      name: nameFor("dop-api", stage),
      ...bundle("api"),
      // Reached only through the dashboard's service binding.
      workersDev: false,
      env: {
        HYPERDRIVE: database,
        JOBS: jobs,
        ...shared,
        ...(yield* settings({
          secrets: [
            "BETTER_AUTH_SECRET",
            "TOKEN_ENCRYPTION_KEY",
            "STRIPE_SECRET_KEY",
            "STRIPE_WEBHOOK_SECRET",
          ],
          text: ["STRIPE_APP_INSTALL_URL"],
          optionalSecrets: ["GOOGLE_CLIENT_SECRET", "BILLING_WEBHOOK_SECRET"],
          optionalText: ["GOOGLE_CLIENT_ID", "STAFF_EMAILS", ...BILLING],
        })),
      },
    }).pipe(keep);

    const worker = yield* Cloudflare.Worker("Worker", {
      name: nameFor("dop-worker", stage),
      ...bundle("worker"),
      workersDev: false,
      // Jobs such as reading a migration file use the CPU for a while.
      limits: { cpuMs: 300_000 },
      // Previews run jobs as they're queued, but no schedules: those fetch
      // from Stripe and send emails on a clock nobody is watching.
      crons:
        production || stage === "staging"
          ? (wranglerConfig("worker").triggers.crons ?? [])
          : [],
      env: {
        HYPERDRIVE: database,
        JOBS: jobs,
        STATE: state,
        ...shared,
        ...(yield* settings({
          secrets: [
            "TOKEN_ENCRYPTION_KEY",
            "STRIPE_SECRET_KEY",
            "ENCHARGE_API_KEY",
          ],
          text: ["EMAIL_FROM_ADDRESS"],
          optionalText: ["EMAIL_FROM_NAME", ...BILLING],
        })),
      },
    }).pipe(keep);

    yield* Cloudflare.Queues.Consumer("JobsConsumer", {
      queueId: jobs.queueId,
      scriptName: worker.workerName,
      deadLetterQueue: deadJobs.queueName,
      // Wake-ups arriving together are one drain. A failed drain is
      // retried; the jobs stay in Postgres either way.
      settings: { batchSize: 100, maxWaitTimeMs: 1000, maxRetries: 3 },
    }).pipe(keep);

    const web = yield* Cloudflare.Worker("Web", {
      name: nameFor("dop-web", stage),
      ...bundle("web"),
      assets: { directory: repoPath("apps/web/.open-next/assets") },
      // Production serves its own domain only; other stages serve
      // workers.dev, behind the Access gate (access.run.ts).
      ...(production
        ? { domain: new URL(webUrl).hostname, workersDev: false }
        : { workersDev: true }),
      env: {
        API: api,
        WORKER_SELF_REFERENCE: Cloudflare.Workers.Self,
        NODE_ENV: "production",
      },
    }).pipe(keep);

    return { url: web.url };
  }),
);
