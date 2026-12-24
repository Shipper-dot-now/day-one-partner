import { affiliates, user } from "@dop/db";
import type { Email } from "@dop/email";
import { announcementStep, jobs } from "@dop/queue";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { createWorkspace, signUp, type TestApp, WEB_URL } from "./harness.ts";
import { asUser, newProgram } from "./programs.ts";

/**
 * Helpers for the announcement tests: a company with programs, affiliates
 * made directly, and the worker's pages run in process. `app` is read
 * when called, since the test app is made in beforeAll.
 */
export function announcementHelpers(app: () => TestApp) {
  async function company() {
    const t = app();
    const email = `owner-${crypto.randomUUID()}@x.test`;
    const cookie = await signUp(t.app, email, "Olive Owner");
    const workspaceId = await createWorkspace(
      t.app,
      cookie,
      `ws-${crypto.randomUUID()}`,
    );
    const base = `/v1/workspaces/${workspaceId}`;
    const program = async () => {
      const response = await t.app.request(
        `${base}/programs`,
        asUser(cookie, "POST", newProgram()),
      );
      expect(response.status).toBe(201);
      return z.object({ id: z.uuid() }).parse(await response.json()).id;
    };
    return { cookie, email, workspaceId, base, program };
  }
  type Company = Awaited<ReturnType<typeof company>>;

  /** An affiliate in a program; the same email is the same person. */
  async function affiliate(
    c: Company,
    programId: string,
    input: { email: string; status?: "approved" | "pending" | "suspended" },
  ) {
    const { db } = app().deps;
    let [person] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, input.email));
    if (!person) {
      const id = crypto.randomUUID();
      await db
        .insert(user)
        .values({ id, email: input.email, name: "Pat", emailVerified: true });
      person = { id };
    }
    await db.insert(affiliates).values({
      workspaceId: c.workspaceId,
      programId,
      userId: person.id,
      status: input.status ?? "approved",
    });
    return person.id;
  }

  const send = (c: Company, body: Record<string, unknown>) =>
    app().app.request(
      `${c.base}/announcements`,
      asUser(c.cookie, "POST", {
        subject: "Double commissions",
        body: "All week.\n\nThanks!",
        ...body,
      }),
    );

  const audience = async (c: Company, query = "") =>
    app().app.request(
      `${c.base}/announcements/audience${query}`,
      asUser(c.cookie, "GET"),
    );

  /** Pages already run, as the worker would have; clear between tests. */
  const ran = new Set<string>();

  /** Runs every queued page, as the worker would, until none is left. */
  async function sendPages() {
    const t = app();
    for (let n = 0; n < 20; n++) {
      const pending = (
        await t.deps.boss.findJobs<{
          announcementId: string;
          after: string | null;
        }>(jobs.announcementSend.name)
      ).filter((job) => !ran.has(job.id));
      if (!pending.length) return;
      for (const job of pending) {
        ran.add(job.id);
        await announcementStep(
          { db: t.deps.db, boss: t.deps.boss, webUrl: WEB_URL },
          job.data,
        );
      }
    }
    throw new Error("Pages kept coming");
  }

  async function emails() {
    const all = await app().deps.boss.findJobs<Email>(jobs.email.name);
    return all
      .map((job) => job.data)
      .filter((email) => email.template.kind === "announcement");
  }

  return { company, affiliate, send, audience, ran, sendPages, emails };
}

/** The token in an announcement's stop link. */
export const tokenOf = (email: Email | undefined) =>
  email?.template.kind === "announcement"
    ? (new URL(email.template.stopUrl).searchParams.get("token") ?? "")
    : "";
