// Writes this API's OpenAPI document to the path given as the first
// argument, for generating the typed client in packages/api-client.
//
// It builds the real app, so the spec comes from exactly the routes that run
// (all of them: /openapi.json serves customers only the public ones), but
// connects to nothing: Postgres only opens connections on
// first use, and no request here reaches them.
import { writeFileSync } from "node:fs";
import { createIpHasher } from "@dop/core";
import { createDb } from "@dop/db";
import { createLogger } from "@dop/logger";
import { providerClients } from "@dop/providers";
import { createJobQueue } from "@dop/queue";
import {
  createConnectionStore,
  createStripeAppOAuth,
  createStripeClient,
  createTokenCipher,
} from "@dop/stripe";
import { createApp } from "./app.ts";
import { createAuth } from "./auth/auth.ts";
import { documentInfo } from "./lib/openapi-document.ts";
import { createStateSigner } from "./lib/signed-state.ts";

const output = process.argv[2];
if (!output) {
  process.stderr.write("usage: node src/openapi-cli.ts <output.json>\n");
  process.exit(2);
}

const UNUSED_URL = "postgres://localhost/openapi-generation-only";
const UNUSED_SECRET = "openapi-generation-only-secret-not-used-at-runtime";
const database = createDb(UNUSED_URL);
const oauth = createStripeAppOAuth({
  secretKey: "sk_test_openapi_generation_only",
  installUrl: "https://marketplace.stripe.com/oauth/v2/authorize",
});
const cipher = createTokenCipher(Buffer.alloc(32).toString("base64"));

const app = createApp({
  logger: createLogger("api", "silent"),
  db: database.db,
  checkDatabase: database.ping,
  boss: createJobQueue(database.db),
  auth: createAuth({
    db: database.db,
    secret: UNUSED_SECRET,
    webUrl: "http://localhost:3000",
    mailer: { send: () => Promise.resolve() },
    // Generating the document never signs anyone in.
    fetchClientMetadata: () =>
      Promise.reject(new Error("no network while generating")),
  }),
  stateSigner: createStateSigner(UNUSED_SECRET),
  cipher,
  hashIp: createIpHasher(UNUSED_SECRET),
  credentialCipher: createTokenCipher(Buffer.alloc(32).toString("base64")),
  urls: { web: "http://localhost:3000" },
  stripe: {
    client: createStripeClient("sk_test_openapi_generation_only"),
    livemode: false,
    appEnabled: true,
    webhookSecret: "whsec_openapi_generation_only",
    clientFor: createStripeClient,
    oauth,
    connections: createConnectionStore({
      db: database.db,
      cipher,
      oauth,
    }),
  },
  providers: {
    clients: providerClients(),
    webhookBaseUrl: "http://localhost:3000",
  },
  automaticPayouts: false,
  managedPayouts: null,
  customDomains: null,
  billing: null,
  staffEmails: new Set(),
  proxySecret: null,
  turnstileSiteKey: null,
  workspaceCreation: { mode: "open" },
  rateLimiter: { consume: async () => ({ allowed: true, retryAfter: null }) },
  trackerSource: "",
  sightingGate: null,
});

// The whole document: the dashboard uses routes the public one leaves out.
const spec = app.getOpenAPI31Document(documentInfo);
writeFileSync(output, `${JSON.stringify(spec, null, 2)}\n`);
process.stdout.write(`wrote ${output}\n`);
