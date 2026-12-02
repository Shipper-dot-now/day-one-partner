import * as Alchemy from "alchemy";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Effect from "effect/Effect";
import { unstable_readConfig } from "wrangler";
import {
  API_SETTINGS,
  neonOrigin,
  settings,
  WORKER_SETTINGS,
} from "./src/settings.ts";
import {
  customDomain,
  dashboardUrl,
  isProduction,
  nameFor,
  repoPath,
  STAGING,
} from "./src/stages.ts";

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
    const domain = yield* customDomain(stage);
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

    const apiSettings = yield* settings(API_SETTINGS);
    const api = yield* Cloudflare.Worker("Api", {
      name: nameFor("dop-api", stage),
      ...bundle("api"),
      // Reached only through the dashboard's service binding.
      workersDev: false,
      // Run next to Neon, not next to the visitor: every query otherwise
      // crosses an ocean (about 330ms each from Europe). Matches
      // apps/api/wrangler.jsonc.
      placement: { region: "aws:us-east-2" },
      env: {
        HYPERDRIVE: database,
        JOBS: jobs,
        STATE: state,
        ...shared,
        ...apiSettings,
        // Companies' own domains are routed to this stage's dashboard
        // Worker (docs/custom-domains.md).
        ...("CUSTOM_DOMAINS_ZONE_ID" in apiSettings
          ? { CUSTOM_DOMAINS_WORKER: nameFor("dop-web", stage) }
          : {}),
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
        production || stage === STAGING
          ? (wranglerConfig("worker").triggers.crons ?? [])
          : [],
      env: {
        HYPERDRIVE: database,
        JOBS: jobs,
        STATE: state,
        ...shared,
        ...(yield* settings(WORKER_SETTINGS)),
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
      // Production, and staging when it has APP_DOMAIN, serve their own
      // domain only; other stages serve workers.dev. Every stage but
      // production asks search engines not to index it.
      ...(domain ? { domain, workersDev: false } : { workersDev: true }),
      env: {
        API: api,
        WORKER_SELF_REFERENCE: Cloudflare.Workers.Self,
        NODE_ENV: "production",
        // Any other host is a company's own domain (apps/web/site-hosts.ts).
        WEB_URL: webUrl,
        ...(production ? {} : { NOINDEX: "1" }),
      },
    }).pipe(keep);

    return { url: web.url };
  }),
);
