import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  createTestApp,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ queueEmails: true });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

function requestReset(email: string) {
  return t.app.request("/api/auth/request-password-reset", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({ email, redirectTo: `${WEB_URL}/reset-password` }),
  });
}

it("keeps reset responses identical and persists the registered account's email before responding", async () => {
  await signUp(t.app, "registered@example.test");
  const known = await requestReset("registered@example.test");
  expect(known.status).toBe(200);
  const jobsAfterKnown = await t.deps.boss.findJobs<Email>(jobs.email.name);
  const resets = jobsAfterKnown.filter(
    (job) => job.data.template.kind === "password-reset",
  );
  expect(resets).toHaveLength(1);
  const reset = resets[0];
  expect(reset?.state).toBe("created");
  expect(reset?.data.to).toBe("registered@example.test");
  const verification = await t.deps.db.query.verification.findFirst({
    where: (table, { like }) => like(table.identifier, "reset-password:%"),
  });
  expect(reset?.data.expiresAt).toBe(verification?.expiresAt.toISOString());
  expect(reset?.data.template.actionUrl).toContain(
    verification?.identifier.slice("reset-password:".length),
  );
  const unknown = await requestReset("missing@example.test");
  expect(unknown.status).toBe(known.status);
  expect(await unknown.json()).toEqual(await known.json());
  const jobsAfterUnknown = await t.deps.boss.findJobs<Email>(jobs.email.name);
  expect(jobsAfterUnknown).toHaveLength(jobsAfterKnown.length);
});
