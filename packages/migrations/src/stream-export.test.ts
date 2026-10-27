import { expect, it } from "vitest";
import { normalizeExportRow } from "./normalize.ts";
import { MigrationConflict } from "./records.ts";
import { exportHeaders, streamExport } from "./stream-export.ts";
import { UploadReadError } from "./upload-errors.ts";

async function* chunks(content: string, size = 17) {
  const data = await Promise.resolve(Buffer.from(content));
  for (let offset = 0; offset < data.length; offset += size)
    yield data.subarray(offset, offset + size);
}
it("streams more than 5000 CSV records and more than 1 MB before reading the full input", async () => {
  const count = 10_001;
  const content = `id,email,name,status,codes\n${Array.from({ length: count }, (_, index) => `${index},partner-${index}@example.test,${"A".repeat(120)},approved,partner-${index}`).join("\n")}`;
  expect(Buffer.byteLength(content)).toBeGreaterThan(1_000_000);
  let consumed = 0;
  async function* input() {
    for await (const chunk of chunks(content, 65_536)) {
      consumed++;
      yield chunk;
    }
  }
  let rows = 0;
  for await (const row of streamExport({ chunks: input(), format: "csv" })) {
    if (!rows)
      expect(consumed).toBeLessThan(
        Math.ceil(Buffer.byteLength(content) / 65_536),
      );
    expect(
      normalizeExportRow({
        row,
        index: rows,
        kind: "promoters",
        source: "rewardful",
        mapping: {},
      }).kind,
    ).toBe("promoters");
    rows++;
  }
  expect(rows).toBe(count);
  // Ten thousand rows take a few seconds on CI's slower runners.
}, 30_000);
it("preserves quoted CSV newlines, escaped quotes and split UTF-8 characters", async () => {
  const content =
    '\ufeffid,name,note\r\n1,"Zoë 🌍","line one\nline ""two"""\r\n2,夏,done';
  const rows = [];
  for await (const row of streamExport({
    chunks: chunks(content, 1),
    format: "csv",
  }))
    rows.push(row);
  expect(rows).toEqual([
    { id: "1", name: "Zoë 🌍", note: 'line one\nline "two"' },
    { id: "2", name: "夏", note: "done" },
  ]);
});
it("streams a JSON array with nested fields and UTF-8 split across chunks", async () => {
  const content = JSON.stringify(
    Array.from({ length: 6001 }, (_, id) => ({
      id: String(id),
      affiliate: { name: "Zoë 🌍" },
      links: ["https://example.test/?via=hello"],
    })),
  );
  let count = 0;
  for await (const row of streamExport({
    chunks: chunks(content, 113),
    format: "json",
  })) {
    expect(exportHeaders(row)).toEqual(["id", "affiliate.name", "links"]);
    count++;
  }
  expect(count).toBe(6001);
});
it.each(['{"id":1}', "[{},]", '[{"id":"cut off', "[null]", "[] trailing"])(
  "rejects malformed or non-record JSON: %s",
  async (content) => {
    await expect(
      collect(streamExport({ chunks: chunks(content), format: "json" })),
    ).rejects.toBeInstanceOf(MigrationConflict);
  },
);
it.each(["id,id\n1,2", "id,name\n1,One,extra"])(
  "rejects conflicting CSV columns",
  async (content) => {
    await expect(
      collect(streamExport({ chunks: chunks(content), format: "csv" })),
    ).rejects.toBeInstanceOf(MigrationConflict);
  },
);
it("preserves storage failures so the worker can retry them", async () => {
  async function* broken() {
    yield await Promise.resolve(Buffer.from("id,name\n1,One\n"));
    throw new UploadReadError("Database unavailable");
  }
  await expect(
    collect(streamExport({ chunks: broken(), format: "csv" })),
  ).rejects.toBeInstanceOf(UploadReadError);
});
it("stops an oversized JSON object before accumulating the rest of its fields", async () => {
  let consumed = 0;
  async function* oversized() {
    yield await Promise.resolve(Buffer.from('[{"items":['));
    for (let index = 0; index < 10_000; index++) {
      consumed++;
      yield Buffer.from(`${index ? "," : ""}"${"A".repeat(1000)}"`);
    }
    yield Buffer.from("]}]");
  }
  await expect(
    collect(streamExport({ chunks: oversized(), format: "json" })),
  ).rejects.toThrow("JSON record is too large");
  expect(consumed).toBeLessThan(1100);
});

async function collect<T>(values: AsyncIterable<T>): Promise<T[]> {
  const result: T[] = [];
  for await (const value of values) result.push(value);
  return result;
}
