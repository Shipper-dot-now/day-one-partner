import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addMember, createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";
import { owner } from "../test/provider-api.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const png = PNG.toString("base64");

// No companies' own domains here: a logo and colour don't need them.
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type As = { cookie: string; workspaceId: string };
const path = (workspaceId: string) => `/v1/workspaces/${workspaceId}/brand`;
const save = (as: As, body: unknown) =>
  t.app.request(path(as.workspaceId), asUser(as.cookie, "PUT", body));

describe("a company's logo and colour", () => {
  it("starts with none", async () => {
    const as = await owner(t);
    const res = await t.app.request(
      path(as.workspaceId),
      asUser(as.cookie, "GET"),
    );
    expect(await res.json()).toEqual({
      logoUrl: null,
      color: null,
      textColor: null,
    });
  });

  it("saves a colour with the text colour that reads on it", async () => {
    const as = await owner(t);
    const res = await save(as, { color: "#FFE600" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      logoUrl: null,
      color: "#ffe600",
      textColor: "#000000",
    });
    const cleared = await save(as, { color: null });
    expect(await cleared.json()).toMatchObject({
      color: null,
      textColor: null,
    });
  });

  it("stores a logo, serves it as an image, and removes it", async () => {
    const as = await owner(t);
    const saved = (await (await save(as, { logo: png })).json()) as {
      logoUrl: string;
    };
    expect(saved.logoUrl).toMatch(
      new RegExp(`^/v1/brands/${as.workspaceId}/logo\\?v=\\d+$`),
    );
    const image = await t.app.request(saved.logoUrl);
    expect(image.status).toBe(200);
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(image.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(Buffer.from(await image.arrayBuffer())).toEqual(PNG);

    // Changing the colour leaves the logo alone.
    expect(await (await save(as, { color: "#000" })).json()).toMatchObject({
      color: "#000000",
      logoUrl: expect.stringContaining("/logo?v="),
    });
    expect(await (await save(as, { logo: null })).json()).toMatchObject({
      logoUrl: null,
      color: "#000000",
    });
    expect((await t.app.request(saved.logoUrl)).status).toBe(404);
  });

  it("refuses what isn't a small PNG, JPEG or WebP, or a hex colour", async () => {
    const as = await owner(t);
    const svg = Buffer.from("<svg onload=alert(1)>").toString("base64");
    for (const [body, error] of [
      [{ logo: svg }, "invalid_logo"],
      [{ logo: "not base64!" }, "invalid_logo"],
      [{ logo: "A".repeat(300_000) }, "logo_too_large"],
      [{ color: "red" }, "invalid_color"],
    ] as const) {
      const res = await save(as, body);
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error });
    }
  });

  it("is set by owners and admins only", async () => {
    const as = await owner(t);
    const cookie = await addMember(t, {
      workspaceId: as.workspaceId,
      email: "member@x.test",
      role: "member",
    });
    expect((await save({ ...as, cookie }, { color: "#000000" })).status).toBe(
      403,
    );
  });

  it("is part of what the public sign-up page reads", async () => {
    const as = await owner(t);
    const program = newProgram();
    await t.app.request(
      `/v1/workspaces/${as.workspaceId}/programs`,
      asUser(as.cookie, "POST", program),
    );
    await save(as, { color: "#0a2a66", logo: png });
    const res = await t.app.request(`/v1/programs/${program.slug}`);
    expect(await res.json()).toMatchObject({
      brand: {
        color: "#0a2a66",
        textColor: "#ffffff",
        logoUrl: expect.stringContaining(`/v1/brands/${as.workspaceId}/logo`),
      },
    });
  });
});
