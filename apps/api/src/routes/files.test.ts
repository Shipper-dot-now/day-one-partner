import { programFiles } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fileHelpers, PDF, pngOf } from "../test/files.ts";
import { addMember, createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const { company, upload } = fileHelpers(() => t);
const BANNER = pngOf(728, 90);

describe("a company's banners and files", () => {
  it("are stored, listed, served, renamed and removed", async () => {
    const c = await company();
    const { res, file } = await upload(c.cookie, c.files, {
      fileName: "leaderboard.png",
      bytes: BANNER,
      name: "Leaderboard banner",
    });
    expect(res.status).toBe(201);
    expect(file).toMatchObject({
      name: "Leaderboard banner",
      fileName: "leaderboard.png",
      type: "image/png",
      size: BANNER.length,
      width: 728,
      height: 90,
      url: `/v1/files/${file.id}`,
    });

    // Anyone with the address gets the image, signed in or not.
    const served = await t.app.request(file.url);
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(served.headers.get("Content-Disposition")).toMatch(/^inline;/);
    expect(served.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(served.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(BANNER);

    const renamed = await t.app.request(
      `${c.files}/${file.id}`,
      asUser(c.cookie, "PATCH", { name: "Top banner" }),
    );
    expect(renamed.status).toBe(200);
    const list = await t.app.request(c.files, asUser(c.cookie, "GET"));
    expect(await list.json()).toMatchObject({
      files: [{ id: file.id, name: "Top banner", url: file.url }],
    });

    const removed = await t.app.request(
      `${c.files}/${file.id}`,
      asUser(c.cookie, "DELETE"),
    );
    expect(removed.status).toBe(204);
    expect((await t.app.request(file.url)).status).toBe(404);
    const empty = await t.app.request(c.files, asUser(c.cookie, "GET"));
    expect(await empty.json()).toEqual({ files: [] });
  });

  it("downloads files that aren't images, named from the file", async () => {
    const c = await company();
    const { file } = await upload(c.cookie, c.files, {
      fileName: "C:\\Users\\me\\Media kit 2027.pdf",
      bytes: PDF,
    });
    expect(file).toMatchObject({
      name: "Media kit 2027",
      fileName: "Media kit 2027.pdf",
      type: "application/pdf",
      width: null,
      height: null,
    });
    const served = await t.app.request(file.url);
    expect(served.headers.get("Content-Disposition")).toBe(
      "attachment; filename*=UTF-8''Media%20kit%202027.pdf",
    );
  });

  it("takes files over the API's usual 2 MB request size", async () => {
    const c = await company();
    const big = pngOf(1200, 628, 3_000_000);
    const { res, file } = await upload(c.cookie, c.files, {
      fileName: "big.png",
      bytes: big,
    });
    expect(res.status).toBe(201);
    expect(file.size).toBe(3_000_000);
  });

  it("goes by what the file is, not its name", async () => {
    const c = await company();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const html = Buffer.from("<!doctype html><script>alert(1)</script>");
    for (const bytes of [svg, html]) {
      const { res, file } = await upload(c.cookie, c.files, {
        fileName: "banner.png",
        bytes,
      });
      expect(res.status).toBe(422);
      expect(file).toMatchObject({ error: "invalid_file" });
    }
    const bad = await t.app.request(
      c.files,
      asUser(c.cookie, "POST", { fileName: "x.png", data: "not base64!" }),
    );
    expect(bad.status).toBe(400);
  });

  it("holds at most 50 files a program and 100 MB a workspace", async () => {
    const c = await company();
    // Rows only: the limits count what's on file, not the bytes themselves.
    const row = (size: number) => ({
      workspaceId: c.workspaceId,
      programId: c.program.id,
      name: "Old",
      fileName: "old.png",
      type: "image/png" as const,
      size,
    });
    await t.deps.db
      .insert(programFiles)
      .values(Array.from({ length: 20 }, () => row(5_000_000)));
    const full = await upload(c.cookie, c.files, {
      fileName: "one-more.png",
      bytes: BANNER,
    });
    expect(full.res.status).toBe(422);
    expect(full.file).toMatchObject({ error: "storage_full" });

    await t.deps.db.delete(programFiles);
    await t.deps.db
      .insert(programFiles)
      .values(Array.from({ length: 50 }, () => row(10)));
    const many = await upload(c.cookie, c.files, {
      fileName: "one-more.png",
      bytes: BANNER,
    });
    expect(many.file).toMatchObject({ error: "too_many_files" });
  });

  it("lets members look but only owners and admins change them", async () => {
    const c = await company();
    const memberCookie = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `member-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    const { file } = await upload(c.cookie, c.files, {
      fileName: "b.png",
      bytes: BANNER,
    });
    const listed = await t.app.request(c.files, asUser(memberCookie, "GET"));
    expect(listed.status).toBe(200);
    const added = await upload(memberCookie, c.files, {
      fileName: "b.png",
      bytes: BANNER,
    });
    expect(added.res.status).toBe(403);
    const removed = await t.app.request(
      `${c.files}/${file.id}`,
      asUser(memberCookie, "DELETE"),
    );
    expect(removed.status).toBe(403);
  });

  it("can't be reached through another workspace's program", async () => {
    const mine = await company();
    const theirs = await company();
    const foreign = `/v1/workspaces/${mine.workspaceId}/programs/${theirs.program.id}/files`;
    const added = await upload(mine.cookie, foreign, {
      fileName: "b.png",
      bytes: BANNER,
    });
    expect(added.res.status).toBe(404);
    expect(
      (await t.app.request(foreign, asUser(mine.cookie, "GET"))).status,
    ).toBe(404);

    const { file } = await upload(theirs.cookie, theirs.files, {
      fileName: "b.png",
      bytes: BANNER,
    });
    for (const method of ["PATCH", "DELETE"] as const) {
      const res = await t.app.request(
        `${foreign}/${file.id}`,
        asUser(
          mine.cookie,
          method,
          method === "PATCH" ? { name: "x" } : undefined,
        ),
      );
      expect(res.status).toBe(404);
    }
    expect((await t.app.request(file.url)).status).toBe(200);
  });

  it("answers an unknown or malformed address with not found", async () => {
    expect(
      (await t.app.request(`/v1/files/${crypto.randomUUID()}`)).status,
    ).toBe(404);
    expect((await t.app.request("/v1/files/nope")).status).toBe(404);
  });
});
