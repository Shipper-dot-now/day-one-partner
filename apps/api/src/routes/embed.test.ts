import { affiliates, embedIdentities, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function company(approval: "auto" | "manual" = "manual") {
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
  const settings = `/v1/workspaces/${workspaceId}/programs/${program.id}/embed`;
  return { cookie, workspaceId, program, settings };
}

type Company = Awaited<ReturnType<typeof company>>;

async function rotate(c: Company) {
  const res = await t.app.request(
    `${c.settings}/secret`,
    asUser(c.cookie, "POST"),
  );
  return ((await res.json()) as { secret: string }).secret;
}

/** What the company's server does: sign the signed-in customer. */
function customerToken(
  secret: string,
  claims: Record<string, unknown> = { sub: "cus_1", email: "jane@example.com" },
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(secret));
}

async function session(slug: string, token: string) {
  const res = await t.app.request(`/v1/embed/${slug}/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  return { res, body: (await res.json()) as { pass?: string; error?: string } };
}

function membership(pass: string) {
  return t.app.request("/v1/embed/membership", {
    headers: { Authorization: `Bearer ${pass}` },
  });
}

describe("embed settings", () => {
  it("creates a secret and shows when, never the secret itself", async () => {
    const c = await company();
    const before = await t.app.request(c.settings, asUser(c.cookie, "GET"));
    expect(await before.json()).toMatchObject({
      embedUrl: `http://localhost:3000/embed/${c.program.slug}`,
      secretCreatedAt: null,
    });
    expect(await rotate(c)).toMatch(/^dop_embed_/);
    const after = await t.app.request(c.settings, asUser(c.cookie, "GET"));
    const body = (await after.json()) as Record<string, unknown>;
    expect(body.secretCreatedAt).toEqual(expect.any(String));
    expect(JSON.stringify(body)).not.toContain("dop_embed_");
  });

  it("is hidden from other workspaces", async () => {
    const c = await company();
    const other = await company();
    const res = await t.app.request(c.settings, asUser(other.cookie, "GET"));
    expect(res.status).toBe(404);
  });
});

describe("embedding the page", () => {
  it("enrolls the customer, approved, and shows their links", async () => {
    const c = await company("manual");
    const secret = await rotate(c);
    const { res, body } = await session(
      c.program.slug,
      await customerToken(secret),
    );
    expect(res.status).toBe(200);
    const mine = await membership(body.pass ?? "");
    expect(mine.status).toBe(200);
    expect(await mine.json()).toMatchObject({
      status: "approved",
      links: [{ code: "jane", url: "https://acme.example/?via=jane" }],
    });
  });

  it("keeps the same promoter when the customer changes email", async () => {
    const c = await company();
    const secret = await rotate(c);
    await session(c.program.slug, await customerToken(secret));
    await session(
      c.program.slug,
      await customerToken(secret, { sub: "cus_1", email: "jane@new.example" }),
    );
    expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
    expect(await t.deps.db.select().from(embedIdentities)).toHaveLength(1);
  });

  it("approves a pending sign-up by the same person", async () => {
    const c = await company("manual");
    const cookie = await signUp(t.app, "jane@example.com", "Jane");
    await t.app.request(
      `/v1/programs/${c.program.slug}/applications`,
      asUser(cookie, "POST", {}),
    );
    const secret = await rotate(c);
    await session(c.program.slug, await customerToken(secret));
    const rows = await t.deps.db.select().from(affiliates);
    expect(rows.map((r) => r.status)).toEqual(["approved"]);
    const users = await t.deps.db
      .select()
      .from(user)
      .where(eq(user.email, "jane@example.com"));
    expect(users).toHaveLength(1);
  });

  it("refuses tokens signed with an old or wrong secret", async () => {
    const c = await company();
    const old = await rotate(c);
    await rotate(c);
    const { res, body } = await session(
      c.program.slug,
      await customerToken(old),
    );
    expect(res.status).toBe(401);
    expect(body.error).toBe("token_invalid");
  });

  it("shows the customer their own stats", async () => {
    const c = await company();
    const { body } = await session(
      c.program.slug,
      await customerToken(await rotate(c)),
    );
    const res = await t.app.request("/v1/embed/stats?days=7&tz=UTC", {
      headers: { Authorization: `Bearer ${body.pass}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      totals: { clicks: 0, referredCustomers: 0, conversionRate: null },
    });
    expect((await t.app.request("/v1/embed/stats")).status).toBe(401);
  });

  it("ends existing passes when the secret is replaced", async () => {
    const c = await company();
    const { body } = await session(
      c.program.slug,
      await customerToken(await rotate(c)),
    );
    expect((await membership(body.pass ?? "")).status).toBe(200);
    await rotate(c);
    expect((await membership(body.pass ?? "")).status).toBe(401);
  });

  it("is unavailable until the company creates a secret", async () => {
    const c = await company();
    const { res } = await session(
      c.program.slug,
      await customerToken("dop_embed_guess"),
    );
    expect(res.status).toBe(404);
  });

  it("only accepts a valid pass, which never works as a sign-in", async () => {
    const c = await company();
    const { body } = await session(
      c.program.slug,
      await customerToken(await rotate(c)),
    );
    expect((await membership(`${body.pass}x`)).status).toBe(401);
    expect((await t.app.request("/v1/embed/membership")).status).toBe(401);
    const asSession = await t.app.request("/v1/me/memberships", {
      headers: { Authorization: `Bearer ${body.pass}` },
    });
    expect(asSession.status).toBe(401);
  });
});

describe("an existing account named by a company's app", () => {
  async function portal(cookie: string) {
    const res = await t.app.request(
      "/v1/me/memberships",
      asUser(cookie, "GET"),
    );
    return ((await res.json()) as { memberships: unknown[] }).memberships;
  }
  async function invitations(cookie: string) {
    const res = await t.app.request(
      "/v1/me/embed-invitations",
      asUser(cookie, "GET"),
    );
    return ((await res.json()) as { invitations: { affiliateId: string }[] })
      .invitations;
  }

  it("stays out of the owner's portal until they accept", async () => {
    const owner = await signUp(t.app, "jane@example.com", "Jane");
    const c = await company();
    const { body } = await session(
      c.program.slug,
      await customerToken(await rotate(c)),
    );
    // The company's own page still works.
    expect((await membership(body.pass ?? "")).status).toBe(200);
    expect(await portal(owner)).toEqual([]);

    const [invite] = await invitations(owner);
    expect(invite).toMatchObject({ companyName: expect.any(String) });
    const accepted = await t.app.request(
      `/v1/me/embed-invitations/${invite?.affiliateId}/accept`,
      asUser(owner, "POST"),
    );
    expect(accepted.status).toBe(204);
    expect(await portal(owner)).toHaveLength(1);
    expect(await invitations(owner)).toEqual([]);
  });

  it("isn't confirmed by the company sending another customer id", async () => {
    const owner = await signUp(t.app, "jane@example.com", "Jane");
    const c = await company();
    const secret = await rotate(c);
    await session(c.program.slug, await customerToken(secret));
    await session(
      c.program.slug,
      await customerToken(secret, { sub: "cus_2", email: "jane@example.com" }),
    );
    expect(await portal(owner)).toEqual([]);
    expect(await invitations(owner)).toHaveLength(1);
  });

  it("keeps its stats private until accepted", async () => {
    const owner = await signUp(t.app, "jane@example.com", "Jane");
    const c = await company();
    await session(c.program.slug, await customerToken(await rotate(c)));
    const [row] = await t.deps.db.select().from(affiliates);
    const res = await t.app.request(
      `/v1/me/memberships/${row?.id}/stats`,
      asUser(owner, "GET"),
    );
    expect(res.status).toBe(404);
  });

  it("is withdrawn when the company suspends them", async () => {
    const owner = await signUp(t.app, "jane@example.com", "Jane");
    const c = await company();
    await session(c.program.slug, await customerToken(await rotate(c)));
    const [row] = await t.deps.db.select().from(affiliates);
    await t.app.request(
      `/v1/workspaces/${c.workspaceId}/affiliates/${row?.id}/decision`,
      asUser(c.cookie, "POST", { decision: "suspend" }),
    );
    expect(await invitations(owner)).toEqual([]);
  });

  it("can only be accepted by its owner", async () => {
    await signUp(t.app, "jane@example.com", "Jane");
    const c = await company();
    await session(c.program.slug, await customerToken(await rotate(c)));
    const [row] = await t.deps.db.select().from(affiliates);
    const res = await t.app.request(
      `/v1/me/embed-invitations/${row?.id}/accept`,
      asUser(c.cookie, "POST"),
    );
    expect(res.status).toBe(404);
  });

  it("needs no yes from someone who had joined the program", async () => {
    const c = await company("auto");
    const owner = await signUp(t.app, "jane@example.com", "Jane");
    await t.app.request(
      `/v1/programs/${c.program.slug}/applications`,
      asUser(owner, "POST", {}),
    );
    await session(c.program.slug, await customerToken(await rotate(c)));
    expect(await portal(owner)).toHaveLength(1);
    expect(await invitations(owner)).toEqual([]);
  });

  it("is accepted by applying on the public sign-up page", async () => {
    const owner = await signUp(t.app, "jane@example.com", "Jane");
    const c = await company("auto");
    await session(c.program.slug, await customerToken(await rotate(c)));
    const applied = await t.app.request(
      `/v1/programs/${c.program.slug}/applications`,
      asUser(owner, "POST", {}),
    );
    expect(applied.status).toBe(200);
    expect(await portal(owner)).toHaveLength(1);
  });
});
