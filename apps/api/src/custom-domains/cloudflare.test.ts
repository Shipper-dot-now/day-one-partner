import { describe, expect, it } from "vitest";
import {
  CloudflareError,
  createCustomHostnames,
  DUPLICATE_HOSTNAME,
} from "./cloudflare.ts";

type Call = { method: string; path: string; body: unknown; token: string };

/** Cloudflare's API, answering each call from `answers` in order. */
function fakeCloudflare(answers: { status?: number; body: unknown }[]) {
  const calls: Call[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      method: request.method,
      path: new URL(request.url).pathname,
      body: await request.json().catch(() => null),
      token: request.headers.get("Authorization") ?? "",
    });
    const answer = answers.shift();
    if (!answer) throw new Error("unexpected call");
    return Response.json(answer.body, { status: answer.status ?? 200 });
  };
  const hostnames = createCustomHostnames({
    zoneId: "zone1",
    apiToken: "token1",
    worker: "dop-web",
    fetchFn,
  });
  return { calls, hostnames };
}

const pending = { id: "ch_1", status: "pending", ssl: { status: "pending" } };

describe("the Cloudflare client for companies' domains", () => {
  it("creates the hostname with HTTP validation, then its Worker route", async () => {
    const { calls, hostnames } = fakeCloudflare([
      { body: { result: pending } },
      { body: { result: { id: "route_1" } } },
    ]);
    expect(await hostnames.add("partners.acme.com")).toEqual({
      hostnameId: "ch_1",
      routeId: "route_1",
    });
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/client/v4/zones/zone1/custom_hostnames",
        body: {
          hostname: "partners.acme.com",
          ssl: { method: "http", type: "dv" },
        },
        token: "Bearer token1",
      },
      {
        method: "POST",
        path: "/client/v4/zones/zone1/workers/routes",
        body: { pattern: "partners.acme.com/*", script: "dop-web" },
        token: "Bearer token1",
      },
    ]);
  });

  it("removes the hostname again when the route can't be made", async () => {
    const { calls, hostnames } = fakeCloudflare([
      { body: { result: pending } },
      { status: 400, body: { errors: [{ code: 10020 }] } },
      { body: { result: { id: "ch_1" } } },
    ]);
    await expect(hostnames.add("partners.acme.com")).rejects.toMatchObject({
      status: 400,
      codes: [10020],
    });
    expect(calls.at(-1)).toMatchObject({
      method: "DELETE",
      path: "/client/v4/zones/zone1/custom_hostnames/ch_1",
    });
  });

  it("reports Cloudflare's code for a hostname someone already added", async () => {
    const { hostnames } = fakeCloudflare([
      { status: 409, body: { errors: [{ code: DUPLICATE_HOSTNAME }] } },
    ]);
    const error = await hostnames.add("partners.acme.com").catch((e) => e);
    expect(error).toBeInstanceOf(CloudflareError);
    expect(error.codes).toEqual([DUPLICATE_HOSTNAME]);
    expect(error.message).not.toContain("token1");
  });

  it("is live only when the hostname and its certificate both are", async () => {
    const { hostnames } = fakeCloudflare([
      {
        body: {
          result: { ...pending, verification_errors: ["CNAME not found"] },
        },
      },
      {
        body: {
          result: {
            id: "ch_1",
            status: "active",
            ssl: {
              status: "pending_validation",
              validation_errors: [{ message: "No certificate yet" }],
            },
          },
        },
      },
      {
        body: {
          result: { id: "ch_1", status: "active", ssl: { status: "active" } },
        },
      },
    ]);
    expect(await hostnames.check("ch_1")).toEqual({
      active: false,
      problem: "CNAME not found",
    });
    expect(await hostnames.check("ch_1")).toEqual({
      active: false,
      problem: "No certificate yet",
    });
    expect(await hostnames.check("ch_1")).toEqual({
      active: true,
      problem: null,
    });
  });

  it("treats what's already gone as removed", async () => {
    const { calls, hostnames } = fakeCloudflare([
      { status: 404, body: { errors: [] } },
      { body: { result: { id: "ch_1" } } },
    ]);
    await hostnames.remove({ hostnameId: "ch_1", routeId: "route_1" });
    expect(calls.map((call) => call.path)).toEqual([
      "/client/v4/zones/zone1/workers/routes/route_1",
      "/client/v4/zones/zone1/custom_hostnames/ch_1",
    ]);
  });
});
