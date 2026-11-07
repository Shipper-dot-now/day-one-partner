import { type Database, programs } from "@dop/db";
import { z } from "@hono/zod-openapi";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

const DAY = 86_400_000;

const dateOrTime = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

/** The filters every export takes. */
export const ExportQuery = z.object({
  programId: z
    .uuid()
    .optional()
    .openapi({ description: "Only this program; default every program" }),
  from: dateOrTime.optional().openapi({
    description:
      "On or after this time (ISO 8601). A date alone means its start, in UTC.",
    example: "2026-10-01",
  }),
  to: dateOrTime.optional().openapi({
    description:
      "Before this time (ISO 8601). A date alone includes that whole day, in UTC.",
    example: "2026-10-31",
  }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .optional()
    .openapi({ description: "At most this many rows; default all" }),
});

export type ExportFilter = z.infer<typeof ExportQuery>;

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** `from` as an instant: a bare date starts at its UTC midnight. */
export function fromInstant(value: string): Date {
  return new Date(isDate(value) ? `${value}T00:00:00Z` : value);
}

/** `to` as an exclusive instant: a bare date runs to the next midnight. */
export function toInstant(value: string): Date {
  if (!isDate(value)) return new Date(value);
  return new Date(new Date(`${value}T00:00:00Z`).getTime() + DAY);
}

/** The date filter on one column; undefined when neither end is given. */
export function dateRange(
  column: PgColumn | SQL,
  filter: Pick<ExportFilter, "from" | "to">,
): SQL | undefined {
  const at = (instant: Date) => sql`${instant.toISOString()}::timestamptz`;
  return and(
    filter.from ? sql`${column} >= ${at(fromInstant(filter.from))}` : undefined,
    filter.to ? sql`${column} < ${at(toInstant(filter.to))}` : undefined,
  );
}

/** Whether a program filter names one of the workspace's programs. */
export async function programInWorkspace(
  db: Database,
  input: { workspaceId: string; programId: string | undefined },
): Promise<boolean> {
  if (!input.programId) return true;
  const [found] = await db
    .select({ id: programs.id })
    .from(programs)
    .where(
      and(
        eq(programs.workspaceId, input.workspaceId),
        eq(programs.id, input.programId),
      ),
    );
  return found !== undefined;
}

/** `commissions-test-2026-11-07.csv`: test-mode files say so. */
export function exportFileName(
  kind: string,
  input: { livemode: boolean | null; now: Date },
) {
  const mode = input.livemode === false ? "-test" : "";
  return `${kind}${mode}-${input.now.toISOString().slice(0, 10)}.csv`;
}
