import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// Phase injects DATABASE_URL when run through the root scripts. Without Phase,
// fall back to the repo-root .env.local; values already in the shell win.
const localEnv = "../../.env.local";
if (!process.env.DATABASE_URL && existsSync(localEnv)) {
  process.loadEnvFile(localEnv);
}

const url = process.env.DATABASE_URL;

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  casing: "snake_case",
  strict: true,
  ...(url ? { dbCredentials: { url } } : {}),
});
