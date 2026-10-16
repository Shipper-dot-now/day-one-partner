import { runMigrations } from "./migrate.ts";

// The deploy's pre-deploy step and CI run this. It prefers the direct
// endpoint: DDL and long transactions don't belong on a connection pooler.
const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
if (!url) {
  process.stderr.write("DATABASE_URL_DIRECT or DATABASE_URL must be set\n");
  process.exit(1);
}

await runMigrations(url);
process.stdout.write("migrations applied\n");
