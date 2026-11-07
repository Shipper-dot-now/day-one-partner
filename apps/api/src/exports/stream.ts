import { csvPlain, csvRows } from "@dop/core";
import type { Logger } from "@dop/logger";

/** Rows read from the database at a time: small enough for a Worker. */
export const EXPORT_PAGE_SIZE = 1000;

/** One page of rows, keyed by the last row's id for the next page. */
export type ExportPage = { rows: string[][]; last: string | null };

/** Reads the page after `after` (null: the first), at most `size` rows. */
export type ExportPager = (input: {
  after: string | null;
  size: number;
}) => Promise<ExportPage>;

/** The page after the cursor, and where the next one starts. */
export function pageOf<T extends { id: string }>(
  found: T[],
  size: number,
  toRow: (row: T) => string[],
): ExportPage {
  return {
    rows: found.map(toRow),
    last: found.length === size ? (found.at(-1)?.id ?? null) : null,
  };
}

/**
 * A CSV file written a page at a time as the client reads it, so a large
 * workspace never sits in memory. Pages are read in the request's own async
 * context (on Workers, its database connection). A failure part-way aborts
 * the body, so the download fails rather than ending early looking whole.
 */
export function csvStream(input: {
  header: string[];
  pages: ExportPager;
  /** At most this many rows; all when absent. */
  limit?: number | undefined;
  logger: Logger;
}): ReadableStream<Uint8Array> {
  // The readable side holds nothing: each write waits for the client.
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>(
    undefined,
    { highWaterMark: 1 },
    { highWaterMark: 0 },
  );
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const write = (rows: string[][]) =>
    writer.write(encoder.encode(csvRows(rows)));

  async function run() {
    await write([input.header.map(csvPlain)]);
    let remaining = input.limit ?? Number.POSITIVE_INFINITY;
    let after: string | null = null;
    do {
      const size = Math.min(EXPORT_PAGE_SIZE, remaining);
      if (size <= 0) break;
      const page: ExportPage = await input.pages({ after, size });
      if (page.rows.length > 0) await write(page.rows);
      remaining -= page.rows.length;
      after = page.last;
    } while (after !== null);
    await writer.close();
  }

  run().catch(async (error: unknown) => {
    input.logger.warn({ err: error }, "CSV export stopped part-way");
    await writer.abort(error).catch(() => undefined);
  });
  return readable;
}

/** The headers of a CSV download named `name`. */
export function csvHeaders(name: string) {
  return {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "no-store",
  };
}
