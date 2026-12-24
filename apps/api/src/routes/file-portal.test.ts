import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fileHelpers, PDF, pngOf } from "../test/files.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const { company, upload, affiliateFiles } = fileHelpers(() => t);

describe("files in the affiliate's portal", () => {
  it("shows approved affiliates the company's files, in order", async () => {
    const c = await company("auto");
    const banner = await upload(c.cookie, c.files, {
      fileName: "banner.png",
      bytes: pngOf(300, 250),
    });
    const kit = await upload(c.cookie, c.files, {
      fileName: "kit.pdf",
      bytes: PDF,
    });
    const files = await affiliateFiles(c.program.slug);
    expect(files).toMatchObject([
      { id: banner.file.id, width: 300, height: 250, url: banner.file.url },
      { id: kit.file.id, type: "application/pdf", url: kit.file.url },
    ]);
  });

  it("shows nothing while the application is pending", async () => {
    const c = await company("manual");
    await upload(c.cookie, c.files, {
      fileName: "banner.png",
      bytes: pngOf(300, 250),
    });
    expect(await affiliateFiles(c.program.slug)).toEqual([]);
  });
});
