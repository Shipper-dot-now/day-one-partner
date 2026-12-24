import { createWorkspace, signUp, type TestApp } from "./harness.ts";
import { asUser, newProgram } from "./programs.ts";

export type FileJson = {
  id: string;
  name: string;
  fileName: string;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
  url: string;
};

const u32 = (n: number) => [
  n >>> 24,
  (n >>> 16) & 255,
  (n >>> 8) & 255,
  n & 255,
];

/** A PNG's header with the given size, padded to `bytes` long. */
export function pngOf(width: number, height: number, bytes = 64): Buffer {
  const header = Buffer.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...u32(13),
    ...Buffer.from("IHDR"),
    ...u32(width),
    ...u32(height),
  ]);
  return Buffer.concat([header, Buffer.alloc(Math.max(0, bytes - 24), 7)]);
}

export const PDF = Buffer.from("%PDF-1.7\n% a media kit\n");

/** Helpers for tests of a company's banners and files. */
export function fileHelpers(app: () => TestApp) {
  async function company(approval: "auto" | "manual" = "auto") {
    const t = app();
    const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
    const workspaceId = await createWorkspace(
      t.app,
      cookie,
      `ws-${crypto.randomUUID()}`,
    );
    const program = (await (
      await t.app.request(
        `/v1/workspaces/${workspaceId}/programs`,
        asUser(cookie, "POST", newProgram({ approval })),
      )
    ).json()) as { id: string; slug: string };
    const files = `/v1/workspaces/${workspaceId}/programs/${program.id}/files`;
    return { cookie, workspaceId, program, files };
  }

  async function upload(
    cookie: string,
    path: string,
    file: { fileName: string; bytes: Buffer; name?: string },
  ) {
    const res = await app().app.request(
      path,
      asUser(cookie, "POST", {
        fileName: file.fileName,
        data: file.bytes.toString("base64"),
        ...(file.name === undefined ? {} : { name: file.name }),
      }),
    );
    return { res, file: (await res.json()) as FileJson };
  }

  /** An affiliate's view of the company's files, after applying. */
  async function affiliateFiles(slug: string) {
    const t = app();
    const cookie = await signUp(t.app, `ada-${crypto.randomUUID()}@x.test`);
    await t.app.request(
      `/v1/programs/${slug}/applications`,
      asUser(cookie, "POST", {}),
    );
    const res = await t.app.request(
      "/v1/me/memberships",
      asUser(cookie, "GET"),
    );
    const { memberships } = (await res.json()) as {
      memberships: { files: FileJson[] }[];
    };
    return memberships[0]?.files;
  }

  return { company, upload, affiliateFiles };
}
