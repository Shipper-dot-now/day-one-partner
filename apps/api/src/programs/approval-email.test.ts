import { affiliates, referralCodes } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";
import { MembershipJson, ProgramJson } from "./json.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function fixture(approval = "manual") {
  const owner = await signUp(t.app, `${crypto.randomUUID()}@owner.test`);
  const workspaceId = await createWorkspace(
    t.app,
    owner,
    `ws-${crypto.randomUUID()}`,
  );
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(owner, "POST", newProgram({ approval })),
    ),
    ProgramJson,
  );
  const cookie = await signUp(
    t.app,
    `${crypto.randomUUID()}@affiliate.test`,
    "Ada",
  );
  return { owner, workspaceId, program, cookie };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function apply(f: Fixture) {
  return t.app.request(
    `/v1/programs/${f.program.slug}/applications`,
    asUser(f.cookie, "POST", {}),
  );
}
function decide(f: Fixture, affiliateId: string, decision = "approve") {
  return t.app.request(
    `/v1/workspaces/${f.workspaceId}/affiliates/${affiliateId}/decision`,
    asUser(f.owner, "POST", { decision }),
  );
}
/** Queued emails of one kind; approvals unless asked otherwise. */
async function queued(kind: Email["template"]["kind"] = "affiliate-approved") {
  const all = await t.deps.boss.findJobs<Email>(jobs.email.name);
  return all.filter((job) => job.data.template.kind === kind);
}

it("queues one approval for concurrent auto applications and later retries", async () => {
  const f = await fixture("auto");
  const responses = await Promise.all([apply(f), apply(f)]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect((await apply(f)).status).toBe(200);
  const messages = await queued();
  expect(messages).toHaveLength(1);
  expect(messages[0]?.data).toMatchObject({
    template: {
      kind: "affiliate-approved",
      name: "Ada",
      programName: f.program.name,
      actionUrl: "http://localhost:3000/portal",
    },
  });
  const [affiliate] = await t.deps.db.select().from(affiliates);
  const [recipient] = await t.deps.db.query.user.findMany({
    where: (u) => eq(u.id, affiliate?.userId ?? ""),
  });
  expect(messages[0]?.data.to).toBe(recipient?.email);
});

it("queues only for an actual manual approval, including concurrent decisions", async () => {
  const f = await fixture();
  const membership = await parsed(apply(f), MembershipJson);
  expect(await queued()).toHaveLength(0);
  const other = await fixture();
  expect((await decide(other, membership.id)).status).toBe(404);
  expect(await queued()).toHaveLength(0);
  const responses = await Promise.all([
    decide(f, membership.id),
    decide(f, membership.id),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([204, 409]);
  expect((await decide(f, membership.id)).status).toBe(409);
  expect((await decide(f, membership.id, "suspend")).status).toBe(204);
  expect(await queued()).toHaveLength(1);
  expect((await decide(f, membership.id)).status).toBe(204);
  expect(await queued()).toHaveLength(2);
});

it("does not notify rejected applicants", async () => {
  const f = await fixture();
  const membership = await parsed(apply(f), MembershipJson);
  expect((await decide(f, membership.id, "reject")).status).toBe(204);
  expect(await queued()).toHaveLength(0);
});

it("rolls auto enrollment and reserved code back when enqueue fails", async () => {
  const f = await fixture("auto");
  const outage = vi
    .spyOn(t.deps.boss, "send")
    .mockRejectedValue(new Error("queue unavailable"));
  try {
    expect((await apply(f)).status).toBe(500);
    expect(await t.deps.db.select().from(affiliates)).toHaveLength(0);
    expect(await t.deps.db.select().from(referralCodes)).toHaveLength(0);
  } finally {
    outage.mockRestore();
  }
  expect((await apply(f)).status).toBe(200);
  expect(await queued()).toHaveLength(1);
});

it("rolls manual approval back when enqueue fails, then permits retry", async () => {
  const f = await fixture();
  const membership = await parsed(apply(f), MembershipJson);
  const outage = vi
    .spyOn(t.deps.boss, "send")
    .mockRejectedValue(new Error("queue unavailable"));
  try {
    expect((await decide(f, membership.id)).status).toBe(500);
    const [affiliate] = await t.deps.db
      .select()
      .from(affiliates)
      .where(eq(affiliates.id, membership.id));
    expect(affiliate?.status).toBe("pending");
    expect(affiliate?.decidedAt).toBeNull();
  } finally {
    outage.mockRestore();
  }
  expect((await decide(f, membership.id)).status).toBe(204);
  expect(await queued()).toHaveLength(1);
});

it("tells the owners and admins about a manual application, once", async () => {
  const f = await fixture();
  const responses = await Promise.all([apply(f), apply(f)]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  const messages = await queued("application-received");
  expect(messages).toHaveLength(1);
  const [owner] = await t.deps.db.query.user.findMany({
    where: (u) => eq(u.name, "Test User"),
  });
  expect(messages[0]?.data).toMatchObject({
    to: owner?.email,
    template: {
      kind: "application-received",
      programName: f.program.name,
      applicantName: "Ada",
      actionUrl: `http://localhost:3000/workspaces/${f.workspaceId}/affiliates`,
    },
  });
});

it("doesn't tell anyone about applications that approve themselves", async () => {
  const f = await fixture("auto");
  await apply(f);
  expect(await queued("application-received")).toHaveLength(0);
});
