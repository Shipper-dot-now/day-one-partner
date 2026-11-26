import { customDomains } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CloudflareError,
  type CustomHostnames,
  DUPLICATE_HOSTNAME,
} from "../custom-domains/cloudflare.ts";
import { addMember, createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";
import { owner } from "../test/provider-api.ts";

/** A stand-in for Cloudflare; tests choose what it answers. */
const cloudflare = {
  added: [] as string[],
  removed: [] as { hostnameId: string | null; routeId: string | null }[],
  active: false,
  problem: null as string | null,
  failure: null as CloudflareError | null,
  reset() {
    cloudflare.added.length = 0;
    cloudflare.removed.length = 0;
    cloudflare.active = false;
    cloudflare.problem = null;
    cloudflare.failure = null;
  },
};

const hostnames: CustomHostnames = {
  add(hostname) {
    if (cloudflare.failure) return Promise.reject(cloudflare.failure);
    cloudflare.added.push(hostname);
    return Promise.resolve({ hostnameId: "ch_1", routeId: "route_1" });
  },
  check: () =>
    Promise.resolve({
      active: cloudflare.active,
      problem: cloudflare.problem,
    }),
  remove(ids) {
    cloudflare.removed.push(ids);
    return Promise.resolve();
  },
};

const TARGET = "customers.dayonepartner.com";
const HOST = "partners.acme.com";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    customDomains: { hostnames, cnameTarget: TARGET },
  });
});
beforeEach(async () => {
  cloudflare.reset();
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

type As = { cookie: string; workspaceId: string };
const path = (workspaceId: string) =>
  `/v1/workspaces/${workspaceId}/custom-domain`;
const setDomain = (as: As, hostname: string) =>
  t.app.request(path(as.workspaceId), asUser(as.cookie, "PUT", { hostname }));
const check = (as: As) =>
  t.app.request(`${path(as.workspaceId)}/check`, asUser(as.cookie, "POST"));

/** Sets the domain and has Cloudflare report it live. */
async function live(as: As, hostname = HOST) {
  await setDomain(as, hostname);
  cloudflare.active = true;
  await check(as);
}

describe("setting a company's own domain", () => {
  it("adds it at Cloudflare and waits for the CNAME", async () => {
    const as = await owner(t);
    const res = await setDomain(as, " https://Partners.Acme.com/ ");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      hostname: HOST,
      status: "pending",
      problem: null,
    });
    expect(cloudflare.added).toEqual([HOST]);

    const status = await t.app.request(
      path(as.workspaceId),
      asUser(as.cookie, "GET"),
    );
    expect(await status.json()).toMatchObject({
      available: true,
      cnameTarget: TARGET,
      domain: { hostname: HOST, status: "pending" },
    });
  });

  it("refuses what can't be a company's subdomain", async () => {
    const as = await owner(t);
    for (const [hostname, error] of [
      ["acme.com", "not_subdomain"],
      ["not a domain", "invalid"],
      [TARGET, "reserved"],
      [`x.${TARGET}`, "reserved"],
    ] as const) {
      const res = await setDomain(as, hostname);
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error });
    }
    expect(cloudflare.added).toEqual([]);
  });

  it("gives a hostname to one workspace only", async () => {
    const first = await owner(t);
    const second = await owner(t);
    await setDomain(first, HOST);
    const taken = await setDomain(second, HOST);
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "hostname_taken" });
    const again = await setDomain(first, "other.acme.com");
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_set" });
    expect(cloudflare.added).toEqual([HOST]);
  });

  it("keeps nothing when Cloudflare refuses", async () => {
    const as = await owner(t);
    cloudflare.failure = new CloudflareError(409, [DUPLICATE_HOSTNAME]);
    const taken = await setDomain(as, HOST);
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "hostname_taken" });
    cloudflare.failure = new CloudflareError(undefined);
    const failed = await setDomain(as, HOST);
    expect(failed.status).toBe(502);
    expect(await t.deps.db.select().from(customDomains)).toEqual([]);
  });

  it("is for owners and admins", async () => {
    const as = await owner(t);
    const cookie = await addMember(t, {
      workspaceId: as.workspaceId,
      email: "member@x.test",
      role: "member",
    });
    const res = await setDomain({ ...as, cookie }, HOST);
    expect(res.status).toBe(403);
    const read = await t.app.request(
      path(as.workspaceId),
      asUser(cookie, "GET"),
    );
    expect(read.status).toBe(200);
  });
});

describe("a domain going live", () => {
  it("stays pending, with Cloudflare's reason, until the CNAME is seen", async () => {
    const as = await owner(t);
    await setDomain(as, HOST);
    cloudflare.problem = "CNAME record not found";
    const waiting = await check(as);
    expect(await waiting.json()).toMatchObject({
      status: "pending",
      problem: "CNAME record not found",
    });
    expect((await t.app.request(`/v1/sites/${HOST}`)).status).toBe(404);

    cloudflare.active = true;
    cloudflare.problem = null;
    const done = await check(as);
    expect(await done.json()).toMatchObject({
      status: "active",
      problem: null,
    });
  });

  it("serves the company's name and programs on its hostname", async () => {
    const as = await owner(t);
    const program = newProgram();
    await t.app.request(
      `/v1/workspaces/${as.workspaceId}/programs`,
      asUser(as.cookie, "POST", program),
    );
    await live(as);
    const site = await t.app.request(`/v1/sites/${HOST.toUpperCase()}`);
    expect(site.status).toBe(200);
    expect(await site.json()).toMatchObject({
      appUrl: "http://localhost:3000",
      programs: [{ slug: program.slug, name: program.name }],
    });
  });

  it("moves the sign-up link to the domain, and back when it's removed", async () => {
    const as = await owner(t);
    const program = newProgram();
    const programs = `/v1/workspaces/${as.workspaceId}/programs`;
    await t.app.request(programs, asUser(as.cookie, "POST", program));
    const signupUrl = async () => {
      const res = await t.app.request(programs, asUser(as.cookie, "GET"));
      const body = (await res.json()) as { programs: { signupUrl: string }[] };
      return body.programs[0]?.signupUrl;
    };
    expect(await signupUrl()).toBe(
      `http://localhost:3000/join/${program.slug}`,
    );
    await setDomain(as, HOST);
    expect(await signupUrl()).toBe(
      `http://localhost:3000/join/${program.slug}`,
    );
    cloudflare.active = true;
    await check(as);
    expect(await signupUrl()).toBe(`https://${HOST}/apply/${program.slug}`);

    const removed = await t.app.request(
      path(as.workspaceId),
      asUser(as.cookie, "DELETE"),
    );
    expect(removed.status).toBe(204);
    expect(cloudflare.removed).toEqual([
      { hostnameId: "ch_1", routeId: "route_1" },
    ]);
    expect(await signupUrl()).toBe(
      `http://localhost:3000/join/${program.slug}`,
    );
    expect((await t.app.request(`/v1/sites/${HOST}`)).status).toBe(404);
  });
});

describe("where own domains aren't set up", () => {
  it("says so and adds nothing", async () => {
    const off = await createTestApp();
    try {
      const as = await owner(off);
      const status = await off.app.request(
        path(as.workspaceId),
        asUser(as.cookie, "GET"),
      );
      expect(await status.json()).toEqual({
        available: false,
        cnameTarget: null,
        domain: null,
      });
      const res = await off.app.request(
        path(as.workspaceId),
        asUser(as.cookie, "PUT", { hostname: HOST }),
      );
      expect(res.status).toBe(503);
    } finally {
      await off.close();
    }
  });
});
