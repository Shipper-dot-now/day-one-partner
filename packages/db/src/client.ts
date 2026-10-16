import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema } from "./schema/index.ts";

type CreateDbOptions = {
  /** Pool size. Keep it small on serverless Postgres; each replica gets its own pool. */
  maxConnections?: number;
};

export function createDb(url: string, options: CreateDbOptions = {}) {
  const client = postgres(url, { max: options.maxConnections ?? 10 });
  const db = drizzle({ client, schema, casing: "snake_case" });
  return {
    db,
    /** Round-trips to Postgres; rejects when the database is unreachable. */
    ping: async () => {
      await client`select 1`;
    },
    close: () => client.end(),
  };
}

export type Database = ReturnType<typeof createDb>["db"];

/** The handle a `db.transaction(async (tx) => ...)` callback receives. */
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Anything queries can run on: the pool, or an open transaction. */
export type Executor = Database | Transaction;
