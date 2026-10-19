/**
 * Whether a query failed on the named unique constraint. Drizzle wraps the
 * driver's error, so this looks through `cause` for Postgres's code 23505.
 */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (let current = error; isObject(current); current = current.cause) {
    if (current.code === "23505" && current.constraint_name === constraint) {
      return true;
    }
  }
  return false;
}

type PostgresErrorFields = {
  code?: unknown;
  constraint_name?: unknown;
  cause?: unknown;
};

function isObject(value: unknown): value is PostgresErrorFields {
  return typeof value === "object" && value !== null;
}
