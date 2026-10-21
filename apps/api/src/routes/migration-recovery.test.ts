import { ledgerEntries, migrationRecords, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { commissionTotals } from "../commissions/queries.ts";
import { migrationHistory } from "../migrations/history.ts";
import { type MigrationInput, MigrationSummary } from "../migrations/json.ts";
import { ProgramJson } from "../programs/json.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());
async function imported(links?: { codes: string[]; links: string[] }) {
  const cookie = await signUp(t.app, "owner@x.test");
  const workspaceId = await createWorkspace(t.app, cookie, "migration");
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram()),
    ),
    ProgramJson,
  );
  const data: MigrationInput = {
    source: "dub",
    sourceAccount: "source",
    programId: program.id,
    livemode: false,
    cutoverAt: "2026-01-01T00:00:00Z",
    customers: [],
    promoters: [
      {
        id: "a1",
        email: "new@x.test",
        name: "Ada",
        status: "approved",
        codes: ["ada"],
        links: ["https://short.example/ada"],
        ...links,
      },
    ],
    balances: [{ id: "b1", promoterId: "a1", amount: "500", currency: "USD" }],
  };
  const base = `/v1/workspaces/${workspaceId}/migrations`;
  const preview = await parsed(
    t.app.request(base, asUser(cookie, "POST", { data, preview: true })),
    MigrationSummary,
  );
  expect(
    (
      await t.app.request(
        base,
        asUser(cookie, "POST", {
          data,
          preview: false,
          fingerprint: preview.fingerprint,
        }),
      )
    ).status,
  ).toBe(200);
  return { cookie, workspaceId, base };
}
it("keeps old links and reverses a balance once without editing its entry", async () => {
  const ctx = await imported();
  const history = await migrationHistory(t.deps.db, ctx.workspaceId);
  expect(history.links).toEqual([
    {
      original: "https://short.example/ada",
      destination: "https://acme.example/?via=ada",
    },
  ]);
  const [balance] = history.balances;
  if (!balance) throw new Error("Missing balance");
  const path = `${ctx.base}/balances/${balance.recordId}/reverse`;
  const outsider = await signUp(t.app, "outsider@x.test");
  expect(
    (
      await t.app.request(
        path,
        asUser(outsider, "POST", { reason: "Correction" }),
      )
    ).status,
  ).toBe(404);
  const first = await t.app.request(
    path,
    asUser(ctx.cookie, "POST", { reason: "Wrong source balance" }),
  );
  const second = await t.app.request(
    path,
    asUser(ctx.cookie, "POST", { reason: "Retry" }),
  );
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual(await second.json());
  const rows = await t.deps.db.select().from(ledgerEntries);
  expect(rows.map((row) => row.amount).sort()).toEqual([-500n, 500n]);
  const records = await t.deps.db.select().from(migrationRecords);
  expect(records.find((row) => row.kind === "balance_reversal")?.note).toBe(
    "Wrong source balance",
  );
  expect(
    await commissionTotals(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: false,
      now: new Date(),
    }),
  ).toEqual([
    { currency: "USD", pending: "0", due: "0", held: "0", paid: "0" },
  ]);
});
it("matches each legacy URL to its own code and preserves landing pages and UTMs", async () => {
  const ctx = await imported({
    codes: ["ada", "launch"],
    links: [
      "https://acme.example/pricing?via=launch&utm_campaign=fall",
      "https://app.acme.example/register?deal=Ada&fp_sid=signup",
    ],
  });
  const history = await migrationHistory(t.deps.db, ctx.workspaceId);
  expect(history.links).toEqual([
    {
      original: "https://acme.example/pricing?via=launch&utm_campaign=fall",
      destination: "https://acme.example/pricing?via=launch&utm_campaign=fall",
    },
    {
      original: "https://app.acme.example/register?deal=Ada&fp_sid=signup",
      destination:
        "https://app.acme.example/register?deal=Ada&fp_sid=signup&via=ada",
    },
  ]);
});
it("lets an imported unverified user establish credentials through password recovery", async () => {
  await imported();
  const reset = await t.app.request("/api/auth/request-password-reset", {
    method: "POST",
    headers: { "content-type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({
      email: "new@x.test",
      redirectTo: `${WEB_URL}/reset-password`,
    }),
  });
  expect(reset.status).toBe(200);
  const importedUser = await t.deps.db.query.user.findFirst({
    where: (table, { eq }) => eq(table.email, "new@x.test"),
  });
  if (!importedUser) throw new Error("Missing imported user");
  const token = await t.deps.db.query.verification.findFirst({
    where: (table, { eq }) => eq(table.value, importedUser.id),
  });
  if (!token) throw new Error("Missing reset token");
  const result = await t.app.request("/api/auth/reset-password", {
    method: "POST",
    headers: { "content-type": "application/json", Origin: WEB_URL },
    body: JSON.stringify({
      token: token.identifier.replace("reset-password:", ""),
      newPassword: "correct horse battery",
    }),
  });
  expect(result.status).toBe(200);
  const account = await t.deps.db.query.account.findFirst({
    where: (table, { eq }) => eq(table.userId, importedUser.id),
  });
  expect(account?.providerId).toBe("credential");
  const users = await t.deps.db.select().from(user);
  expect(users.find((row) => row.id === importedUser.id)?.emailVerified).toBe(
    false,
  );
});
