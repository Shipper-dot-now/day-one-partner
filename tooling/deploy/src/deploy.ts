// Deploys a stage: migrates its database, builds the Cloudflare bundles, then
// applies the Alchemy stack. Run through the root scripts (docs/deploying.md):
//
//   pnpm deploy:production | deploy:staging | deploy:preview <stage>
//   pnpm destroy:preview <stage>
//
// Each stage reads its settings from one env file in this package:
// .env.production, .env.staging, or .env.preview for every preview.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { runMigrations } from "@dop/db/migrate";
import { isProduction, repoPath } from "./stages.ts";

const [command = "", stage = ""] = process.argv.slice(2);

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** Stops on the first failing step; the steps before it stay done. */
function run(args: string[], cwd: string, env: Record<string, string> = {}) {
  const result = spawnSync("pnpm", args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) fail(`Failed: pnpm ${args.join(" ")}`);
}

/** The env file's NEXT_PUBLIC_ settings, which Next.js builds into the dashboard. */
function publicSettings(envFile: string): Record<string, string> {
  const settings = parseEnv(readFileSync(envFile, "utf8"));
  return Object.fromEntries(
    Object.entries(settings).filter(
      (entry): entry is [string, string] =>
        entry[0].startsWith("NEXT_PUBLIC_") && typeof entry[1] === "string",
    ),
  );
}

function envFileFor(name: string): string {
  const kind = isProduction(name) || name === "staging" ? name : "preview";
  const file = repoPath(`tooling/deploy/.env.${kind}`);
  if (!existsSync(file)) {
    fail(`Missing ${file}; copy .env.${kind}.example and fill it in.`);
  }
  return file;
}

/** Migrations run before the new code, so they must stay additive. */
async function migrate(envFile: string): Promise<void> {
  const url = parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL_DIRECT;
  if (!url) fail(`Set DATABASE_URL_DIRECT in ${envFile}`);
  await runMigrations(url);
  process.stdout.write("migrations applied\n");
}

const alchemy = (args: string[]) =>
  run(["exec", "alchemy", ...args, "--yes"], repoPath("tooling/deploy"));

// Stage names become part of Worker names and hostnames.
if (!/^[a-z][a-z0-9-]{0,24}$/.test(stage)) {
  fail("Name a stage: production, staging, or a preview such as pr-12");
}

switch (command) {
  case "deploy": {
    const envFile = envFileFor(stage);
    await migrate(envFile);
    run(["build:cloudflare"], repoPath(""), publicSettings(envFile));
    alchemy(["deploy", "--stage", stage, "--env-file", envFile]);
    break;
  }
  case "destroy":
    if (isProduction(stage)) fail("Production is never destroyed from here.");
    alchemy(["destroy", "--stage", stage, "--env-file", envFileFor(stage)]);
    break;
  default:
    fail("Usage: deploy.ts deploy|destroy <stage>");
}
