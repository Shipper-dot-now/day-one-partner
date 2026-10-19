import { scriptSightings } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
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

async function company() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, workspaceId };
}

/** The tracking script reporting in from a page on `origin`. */
function seen(key: string, origin = "https://www.acme.example") {
  return t.app.request("/v1/track/seen", {
    method: "POST",
    headers: { "Content-Type": "text/plain", Origin: origin },
    body: JSON.stringify({ key }),
  });
}

type Report = {
  checks: { id: string; status: string; fix: string | null }[];
};

async function report(cookie: string, workspaceId: string) {
  const res = await t.app.request(
    `/v1/workspaces/${workspaceId}/setup-check`,
    asUser(cookie, "GET"),
  );
  return { res, body: (await res.json()) as Report };
}

const statuses = (body: Report) =>
  Object.fromEntries(body.checks.map((c) => [c.id, c.status]));

describe("the script reporting in", () => {
  it("remembers each host it loaded on, once", async () => {
    const { workspaceId } = await company();
    expect((await seen(workspaceId)).status).toBe(204);
    await seen(workspaceId);
    await seen(workspaceId, "https://app.acme.example");

    const rows = await t.deps.db.select().from(scriptSightings);
    expect(rows.map((r) => r.host).sort()).toEqual([
      "app.acme.example",
      "www.acme.example",
    ]);
  });

  it("records nothing for an unknown key or a missing origin", async () => {
    await seen("ws_nobody");
    await t.app.request("/v1/track/seen", {
      method: "POST",
      body: JSON.stringify({ key: "ws_nobody" }),
    });
    expect(await t.deps.db.select().from(scriptSightings)).toHaveLength(0);
  });

  it("rejects malformed requests", async () => {
    const res = await t.app.request("/v1/track/seen", {
      method: "POST",
      body: "not json",
    });
    expect(res.status).toBe(400);
  });
});

describe("GET /v1/workspaces/{id}/setup-check", () => {
  it("lists what a new workspace still has to do", async () => {
    const { cookie, workspaceId } = await company();
    const { res, body } = await report(cookie, workspaceId);
    expect(res.status).toBe(200);
    expect(statuses(body)).toEqual({
      program: "fail",
      tracking_script: "fail",
      stripe_connection: "fail",
      referral_clicks: "warn",
    });
  });

  it("passes the tracking check once the script runs on the program's site", async () => {
    const { cookie, workspaceId } = await company();
    await t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram()),
    );
    await seen(workspaceId, "https://app.acme.example");
    expect(
      statuses((await report(cookie, workspaceId)).body).tracking_script,
    ).toBe("fail");

    await seen(workspaceId, "https://www.acme.example");
    expect(statuses((await report(cookie, workspaceId)).body)).toMatchObject({
      program: "pass",
      tracking_script: "pass",
    });
  });

  it("is hidden from people outside the workspace", async () => {
    const { workspaceId } = await company();
    const stranger = await signUp(t.app, `x-${crypto.randomUUID()}@x.test`);
    const { res } = await report(stranger, workspaceId);
    expect(res.status).toBe(404);
  });
});
