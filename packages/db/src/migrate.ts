import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

/**
 * Applies pending migrations with drizzle-orm's runtime migrator, which ships
 * in production installs (drizzle-kit is dev-only). Runs as the deploy's
 * pre-deploy step and in CI. Prefers the direct endpoint: DDL and long
 * transactions don't belong on a connection pooler.
 */
const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
if (!url) {
  process.stderr.write("DATABASE_URL_DIRECT or DATABASE_URL must be set\n");
  process.exit(1);
}

const client = postgres(url, { max: 1, onnotice: () => {} });
try {
  await migrate(drizzle({ client }), {
    migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
  });
  process.stdout.write("migrations applied\n");
} finally {
  await client.end();
}
