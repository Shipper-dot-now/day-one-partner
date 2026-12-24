import { customDomains, siteSignInCodes } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, signUp, type TestApp } from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";
import { owner } from "../test/provider-api.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A company with one program and its own domain, already serving. */
async function company(hostname: string, approval: "auto" | "manual") {
  const as = await owner(t);
  const program = newProgram({ approval });
  const created = await t.app.request(
    `/v1/workspaces/${as.workspaceId}/programs`,
    asUser(as.cookie, "POST", program),
  );
  expect(created.status).toBe(201);
  await t.deps.db.insert(customDomains).values({
    workspaceId: as.workspaceId,
    hostname,
    status: "active",
  });
  return { ...as, hostname, slug: program.slug };
}
type Company = Awaited<ReturnType<typeof company>>;

const post = (path: string, body: unknown) =>
  t.app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const askCode = (c: Company, body: Record<string, unknown>) =>
  post(`/v1/sites/${c.hostname}/code`, body);
const signIn = (c: Company, body: Record<string, unknown>) =>
  post(`/v1/sites/${c.hostname}/session`, body);
const portal = (hostname: string, pass: string) =>
  t.app.request(`/v1/sites/${hostname}/portal`, {
    headers: { authorization: `Bearer ${pass}` },
  });

/** The codes emailed so far, oldest first. */
async function codesSentTo(to: string): Promise<string[]> {
  const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
  return queued.flatMap((job) =>
    job.data.to === to.toLowerCase() &&
    job.data.template.kind === "site-sign-in-code"
      ? [job.data.template.code]
      : [],
  );
}

/** Signs in on the company's domain, applying from its program's page. */
async function applyAndSignIn(c: Company, email: string) {
  expect((await askCode(c, { email, slug: c.slug })).status).toBe(204);
  const code = (await codesSentTo(email)).at(-1);
  const res = await signIn(c, { email, code, slug: c.slug, name: "Ada" });
  expect(res.status).toBe(200);
  return ((await res.json()) as { pass: string }).pass;
}

describe("signing in on a company's own domain", () => {
  it("applies a new affiliate with an emailed code and shows their portal", async () => {
    const c = await company("partners.acme.test", "auto");
    const pass = await applyAndSignIn(c, "Ada@Example.com");
    const res = await portal(c.hostname, pass);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      memberships: { status: string; program: { slug: string } }[];
      payouts: unknown[];
    };
    expect(body.memberships).toMatchObject([
      { status: "approved", program: { slug: c.slug } },
    ]);
    expect(body.payouts).toEqual([]);
  });

  it("emails in the company's name, linking to its own portal", async () => {
    const c = await company("partners.acme.test", "auto");
    await applyAndSignIn(c, "ada@example.com");
    const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
    const kinds = (kind: string) =>
      queued.filter((job) => job.data.template.kind === kind);
    const [approved] = kinds("affiliate-approved");
    expect(approved?.data.template).toMatchObject({
      actionUrl: "https://partners.acme.test/dashboard",
    });
    expect(approved?.data.sender).toMatchObject({ name: expect.any(String) });
    const [code] = kinds("site-sign-in-code");
    expect(code?.data.sender?.name).toBe(approved?.data.sender?.name);
  });

  it("shows only this company's programs, not others the affiliate promotes", async () => {
    const acme = await company("partners.acme.test", "auto");
    const other = await company("partners.other.test", "auto");
    await applyAndSignIn(other, "ada@example.com");
    const pass = await applyAndSignIn(acme, "ada@example.com");
    const body = (await (await portal(acme.hostname, pass)).json()) as {
      memberships: { program: { slug: string } }[];
    };
    expect(body.memberships.map((m) => m.program.slug)).toEqual([acme.slug]);
  });

  it("signs in an existing affiliate, and sends nothing to a stranger", async () => {
    const c = await company("partners.acme.test", "manual");
    await applyAndSignIn(c, "ada@example.com");
    expect((await askCode(c, { email: "ada@example.com" })).status).toBe(204);
    const codes = await codesSentTo("ada@example.com");
    expect(codes).toHaveLength(2);
    const back = await signIn(c, { email: "ada@example.com", code: codes[1] });
    expect(back.status).toBe(200);

    // Someone with an account but no membership gets the same answer, and
    // no code: the page can't tell who promotes the company.
    await signUp(t.app, "stranger@example.com");
    expect((await askCode(c, { email: "stranger@example.com" })).status).toBe(
      204,
    );
    expect(await codesSentTo("stranger@example.com")).toEqual([]);
  });

  it("takes a code once, and not after five wrong ones", async () => {
    const c = await company("partners.acme.test", "auto");
    await askCode(c, { email: "ada@example.com", slug: c.slug });
    const [code = ""] = await codesSentTo("ada@example.com");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let n = 0; n < 5; n++) {
      const res = await signIn(c, { email: "ada@example.com", code: wrong });
      expect(res.status).toBe(422);
    }
    const locked = await signIn(c, {
      email: "ada@example.com",
      code,
      slug: c.slug,
    });
    expect(locked.status).toBe(422);
  });

  it("counts guesses made at the same time", async () => {
    const c = await company("partners.acme.test", "auto");
    await askCode(c, { email: "ada@example.com", slug: c.slug });
    const [code = ""] = await codesSentTo("ada@example.com");
    const wrong = code === "000000" ? "111111" : "000000";
    // The right code comes last, after far more than five wrong ones.
    const guesses = await Promise.all(
      [...Array.from({ length: 40 }, () => wrong), code].map((guess) =>
        signIn(c, { email: "ada@example.com", code: guess, slug: c.slug }),
      ),
    );
    expect(guesses.map((res) => res.status)).not.toContain(200);
    const [row] = await t.deps.db.select().from(siteSignInCodes);
    expect(row?.attempts).toBe(5);
  });

  it("gives no more tries for asking again after wrong ones", async () => {
    const c = await company("partners.acme.test", "auto");
    const email = "ada@example.com";
    const ask = () => askCode(c, { email, slug: c.slug });
    /** Past the pause between codes. */
    const wait = () =>
      t.deps.db
        .update(siteSignInCodes)
        .set({ createdAt: new Date(Date.now() - 60_000) });
    await ask();
    await signIn(c, { email, code: "000000" });
    await wait();
    // The new code gets its own 15 minutes, but not its own five tries.
    await t.deps.db
      .update(siteSignInCodes)
      .set({ expiresAt: new Date(Date.now() + 30_000) });
    await ask();
    const [row] = await t.deps.db.select().from(siteSignInCodes);
    expect(row?.attempts).toBe(1);
    expect(row?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    for (let n = 0; n < 4; n++) await signIn(c, { email, code: "000000" });
    await wait();
    // Used up: no code that couldn't work is sent, and the last one is dead.
    expect((await ask()).status).toBe(204);
    const codes = await codesSentTo(email);
    expect(codes).toHaveLength(2);
    const locked = await signIn(c, { email, code: codes[1], slug: c.slug });
    expect(locked.status).toBe(422);

    // Once that window is over, a new code starts afresh.
    await wait();
    await t.deps.db
      .update(siteSignInCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    await ask();
    const fresh = (await codesSentTo(email)).at(-1);
    const back = await signIn(c, { email, code: fresh, slug: c.slug });
    expect(back.status).toBe(200);
  });

  it("refuses another company's program and a domain that doesn't serve", async () => {
    const acme = await company("partners.acme.test", "auto");
    const other = await company("partners.other.test", "auto");
    const res = await askCode(acme, {
      email: "a@example.com",
      slug: other.slug,
    });
    expect(res.status).toBe(404);
    expect(
      (await post("/v1/sites/nowhere.test/code", { email: "a@example.com" }))
        .status,
    ).toBe(404);
  });
});

describe("a pass from a company's domain", () => {
  it("works only on that domain, and ends when the domain is removed", async () => {
    const acme = await company("partners.acme.test", "auto");
    const other = await company("partners.other.test", "auto");
    const pass = await applyAndSignIn(acme, "ada@example.com");
    expect((await portal(other.hostname, pass)).status).toBe(401);
    expect((await portal(acme.hostname, "not-a-pass")).status).toBe(401);
    // It never signs anyone in to the dashboard.
    const me = await t.app.request("/v1/me/memberships", {
      headers: { authorization: `Bearer ${pass}` },
    });
    expect(me.status).toBe(401);

    await t.deps.db
      .delete(customDomains)
      .where(eq(customDomains.workspaceId, acme.workspaceId));
    expect((await portal(acme.hostname, pass)).status).toBe(401);
  });

  it("shows stats for the affiliate's own membership only", async () => {
    const acme = await company("partners.acme.test", "auto");
    const other = await company("partners.other.test", "auto");
    const bobPass = await applyAndSignIn(other, "bob@example.com");
    const bob = (await (await portal(other.hostname, bobPass)).json()) as {
      memberships: { id: string }[];
    };
    const pass = await applyAndSignIn(acme, "ada@example.com");
    const ada = (await (await portal(acme.hostname, pass)).json()) as {
      memberships: { id: string }[];
    };
    const stats = (affiliateId: string | undefined) =>
      t.app.request(
        `/v1/sites/${acme.hostname}/affiliates/${affiliateId}/stats`,
        { headers: { authorization: `Bearer ${pass}` } },
      );
    expect((await stats(ada.memberships[0]?.id)).status).toBe(200);
    expect((await stats(bob.memberships[0]?.id)).status).toBe(404);
  });
});
