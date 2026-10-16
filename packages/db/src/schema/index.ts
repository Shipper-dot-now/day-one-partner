import * as auth from "./auth.ts";
import * as events from "./events.ts";
import * as stripe from "./stripe.ts";

/** Every table, for the Drizzle client's relational queries. */
export const schema = { ...auth, ...events, ...stripe };

/** The tables Better Auth's Drizzle adapter reads and writes. */
export const authTables = auth;
