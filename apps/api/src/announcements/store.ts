import {
  type Announcement,
  announcementAudience,
  announcementSubscriptions,
  announcements,
  companyEmails,
  type Database,
  organization,
  programs,
  type RateLimiter,
  user,
} from "@dop/db";
import {
  enqueueAnnouncement,
  type JobQueue,
  jobs,
  stopTokens,
  stopUrlOf,
  transactionDb,
} from "@dop/queue";
import { and, desc, eq } from "drizzle-orm";

/** Real sends a workspace may make a day, and test sends an hour. */
export const SENDS_PER_DAY = 3;
export const TESTS_PER_HOUR = 10;

type Deps = {
  db: Database;
  boss: JobQueue;
  rateLimiter: RateLimiter;
  webUrl: string;
};
type Sender = { id: string; email: string; name: string };
type NewAnnouncement = {
  subject: string;
  body: string;
  programId?: string | null | undefined;
  test?: boolean | undefined;
};

export type SendResult =
  | {
      ok: true;
      announcement: Announcement | null;
      programName: string | null;
      recipients: number;
    }
  | { ok: false; reason: "program_not_found" | "no_recipients" }
  | { ok: false; reason: "rate_limited"; retryAfter: number };

/** The workspace's announcements, newest first, with whom each went to. */
export async function listAnnouncements(db: Database, workspaceId: string) {
  const rows = await db
    .select({
      item: announcements,
      programName: programs.name,
      sentBy: user.name,
    })
    .from(announcements)
    .leftJoin(programs, eq(programs.id, announcements.programId))
    .leftJoin(user, eq(user.id, announcements.sentByUserId))
    .where(eq(announcements.workspaceId, workspaceId))
    .orderBy(desc(announcements.createdAt))
    .limit(50);
  return rows.map(({ item, programName, sentBy }) =>
    announcementJson(item, programName, sentBy),
  );
}

export function announcementJson(
  item: Announcement,
  programName: string | null,
  sentBy: string | null,
) {
  return {
    id: item.id,
    programId: item.programId,
    programName,
    subject: item.subject,
    body: item.body,
    recipients: item.recipients,
    sentBy,
    createdAt: item.createdAt.toISOString(),
  };
}

/** The program, if it's the workspace's; undefined when it isn't. */
async function programOf(
  db: Database,
  workspaceId: string,
  programId: string | null,
) {
  if (!programId) return null;
  const [row] = await db
    .select({ id: programs.id, name: programs.name })
    .from(programs)
    .where(
      and(eq(programs.id, programId), eq(programs.workspaceId, workspaceId)),
    );
  return row;
}

/** How many people an announcement would reach; null for another's program. */
export async function audienceOf(
  db: Database,
  workspaceId: string,
  programId: string | null,
): Promise<number | null> {
  if ((await programOf(db, workspaceId, programId)) === undefined) return null;
  return announcementAudience(db, { workspaceId, programId });
}

/** Emails the sender alone, as their affiliates would see it. */
async function sendTest(
  deps: Deps,
  workspaceId: string,
  sender: Sender,
  input: NewAnnouncement,
) {
  await deps.db.transaction(async (tx) => {
    const tokens = await stopTokens(tx, workspaceId, [sender.id]);
    const company = await companyEmails(tx, {
      workspaceId,
      webUrl: deps.webUrl,
    });
    await enqueueAnnouncement(
      deps.boss,
      {
        item: input,
        person: sender,
        company,
        stopUrl: stopUrlOf(deps.webUrl, tokens.get(sender.id) ?? ""),
      },
      { db: transactionDb(tx) },
    );
  });
}

/**
 * Sends an announcement to the company's approved affiliates (or one
 * program's), or, as a test, to the sender alone. A real one is recorded
 * and its first page queued together; the worker sends the rest.
 */
export async function sendAnnouncement(
  deps: Deps,
  scope: { workspaceId: string; sender: Sender },
  input: NewAnnouncement,
): Promise<SendResult> {
  const { workspaceId, sender } = scope;
  const programId = input.programId ?? null;
  const program = await programOf(deps.db, workspaceId, programId);
  if (program === undefined) return { ok: false, reason: "program_not_found" };
  const recipients = input.test
    ? 1
    : await announcementAudience(deps.db, { workspaceId, programId });
  if (!recipients) return { ok: false, reason: "no_recipients" };
  const { allowed, retryAfter } = await deps.rateLimiter.consume(
    `announce${input.test ? "-test" : ""}:${workspaceId}`,
    input.test
      ? { window: 3600, max: TESTS_PER_HOUR }
      : { window: 86_400, max: SENDS_PER_DAY },
  );
  if (!allowed)
    return { ok: false, reason: "rate_limited", retryAfter: retryAfter ?? 60 };
  if (input.test) {
    await sendTest(deps, workspaceId, sender, input);
    return { ok: true, announcement: null, programName: null, recipients: 1 };
  }
  const announcement = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(announcements)
      .values({
        workspaceId,
        programId,
        subject: input.subject,
        body: input.body,
        recipients,
        sentByUserId: sender.id,
      })
      .returning();
    if (!row) throw new Error("Announcement insert returned nothing");
    await deps.boss.send(
      jobs.announcementSend.name,
      { announcementId: row.id, after: null },
      { db: transactionDb(tx) },
    );
    return row;
  });
  return {
    ok: true,
    announcement,
    programName: program?.name ?? null,
    recipients,
  };
}

/** Whose announcements a "stop these emails" link is about; null if unknown. */
export async function findSubscription(db: Database, token: string) {
  const [row] = await db
    .select({
      companyName: organization.name,
      stoppedAt: announcementSubscriptions.stoppedAt,
    })
    .from(announcementSubscriptions)
    .innerJoin(
      organization,
      eq(organization.id, announcementSubscriptions.workspaceId),
    )
    .where(eq(announcementSubscriptions.token, token));
  return row
    ? { companyName: row.companyName, subscribed: row.stoppedAt === null }
    : null;
}

/** Stops (or restarts) a company's announcements to the link's person. */
export async function setSubscription(
  db: Database,
  token: string,
  subscribed: boolean,
) {
  const updated = await db
    .update(announcementSubscriptions)
    .set({ stoppedAt: subscribed ? null : new Date() })
    .where(eq(announcementSubscriptions.token, token))
    .returning({ token: announcementSubscriptions.token });
  return updated.length ? findSubscription(db, token) : null;
}
