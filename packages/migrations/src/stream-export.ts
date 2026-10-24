import { Readable } from "node:stream";
import type { MigrationRawRow } from "@dop/db";
import { JSONParser } from "@streamparser/json";
import { parse } from "csv-parse";
import { z } from "zod";
import { jsonTokenGuard } from "./json-token-guard.ts";
import { MigrationConflict } from "./records.ts";
import { UploadReadError } from "./upload-errors.ts";

const RawRow = z.record(z.string(), z.json());
const Cells = z.array(z.string());
export async function* streamExport(input: {
  chunks: AsyncIterable<Uint8Array>;
  format: "csv" | "json";
}): AsyncGenerator<MigrationRawRow> {
  try {
    if (input.format === "json") yield* jsonRows(input.chunks);
    else yield* csvRows(input.chunks);
  } catch (error) {
    if (error instanceof MigrationConflict || error instanceof UploadReadError)
      throw error;
    throw new MigrationConflict(
      "Use a valid UTF-8 CSV with unique headers or a JSON array of records.",
    );
  }
}
async function* csvRows(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<MigrationRawRow> {
  const source = Readable.from(decodeChunks(chunks));
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    trim: true,
    max_record_size: 50_000,
  });
  source.on("error", (error) => parser.destroy(error));
  source.pipe(parser);
  let headers: string[] | null = null;
  try {
    for await (const value of parser) {
      const cells = Cells.parse(value);
      if (!headers) {
        validateHeaders(cells);
        headers = cells;
        continue;
      }
      yield Object.fromEntries(
        headers.map((header, index) => [header, cells[index] ?? ""]),
      );
    }
  } finally {
    source.destroy();
    parser.destroy();
  }
}
function validateHeaders(headers: string[]) {
  if (
    !headers.length ||
    headers.length > 100 ||
    headers.some((header) => !header) ||
    new Set(headers).size !== headers.length
  )
    throw new MigrationConflict(
      "CSV headers must be unique and nonempty, with up to 100 columns.",
    );
}
async function* jsonRows(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<MigrationRawRow> {
  const parser = new JSONParser({
    paths: ["$.*"],
    keepStack: false,
    stringBufferSize: 64 * 1024,
    emitPartialTokens: true,
  });
  let rows: MigrationRawRow[] = [];
  parser.onToken = jsonTokenGuard();
  parser.onValue = ({ value }) => {
    if (JSON.stringify(value).length > 1_000_000)
      throw new MigrationConflict(
        "A JSON record is too large. Keep each record below 1 MB.",
      );
    rows.push(RawRow.parse(value));
  };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of chunks) {
    parser.write(decoder.decode(chunk, { stream: true }));
    yield* rows;
    rows = [];
  }
  const final = decoder.decode();
  if (final) parser.write(final);
  if (!parser.isEnded) parser.end();
  yield* rows;
}

export function exportHeaders(
  row: MigrationRawRow,
  prefix = "",
  depth = 0,
): string[] {
  return Object.entries(row)
    .flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      const nested = RawRow.safeParse(value);
      return nested.success && depth < 3
        ? exportHeaders(nested.data, path, depth + 1)
        : [path];
    })
    .slice(0, 100);
}

async function* decodeChunks(chunks: AsyncIterable<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of chunks)
    yield decoder.decode(chunk, { stream: true });
  const final = decoder.decode();
  if (final) yield final;
}
