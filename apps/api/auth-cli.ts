// Entry point for `pnpm auth:generate`: the Better Auth CLI reads the auth
// config from here to generate packages/db/src/schema/auth.ts. It builds the
// real config from createAuth, so the generated schema can't drift from what
// runs; the database client is never connected.
import { createDb } from "@dop/db";
import { createAuth } from "./src/auth/auth.ts";

export const auth = createAuth({
  db: createDb("postgres://localhost/schema-generation-only").db,
  secret: "schema-generation-only-secret-not-used-at-runtime",
  webUrl: "http://localhost:3000",
  mailer: { send: () => Promise.resolve() },
  fetchClientMetadata: () =>
    Promise.reject(new Error("no network while generating")),
});
