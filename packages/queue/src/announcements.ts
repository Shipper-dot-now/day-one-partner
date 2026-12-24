import {
  ANNOUNCEMENT_PAGE,
  type Announcement,
  announcementSubscriptions,
  announcements,
  type CompanySender,
  companyEmails,
  type Database,
  type Executor,
  nextAnnouncementRecipients,
} from "@dop/db";
import { and, eq, inArray } from "drizzle-orm";
import { jobs } from "./definitions.ts";
import { enqueueEmail } from "./email-queue.ts";
import type { JobQueue } from "./index.ts";
import { transactionDb } from "./store.ts";

/** How long an announcement may wait to be delivered, as for approvals. */
const DELIVERY_WINDOW_MS = 7 * 24 * 3600_000;

/** A secret for a "stop these emails" link: 32 random hex characters. */
function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * Each person's "stop these emails" secret for one company, made the first
 * time they're sent an announcement and kept after.
 */
export async function stopTokens(
  db: Executor,
  workspaceId: string,
  userIds: string[],
): Promise<Map<string, string>> {
  if (!userIds.length) return new Map();
  await db
    .insert(announcementSubscriptions)
    .values(
      userIds.map((userId) => ({ workspaceId, userId, token: newToken() })),
    )
    .onConflictDoNothing();
  const rows = await db
    .select({
      userId: announcementSubscriptions.userId,
      token: announcementSubscriptions.token,
    })
    .from(announcementSubscriptions)
    .where(
      and(
        eq(announcementSubscriptions.workspaceId, workspaceId),
        inArray(announcementSubscriptions.userId, userIds),
      ),
    );
  return new Map(rows.map((row) => [row.userId, row.token]));
}

type Person = { id: string; email: string; name: string };

/** Queues one person's copy of an announcement, in the company's name. */
export async function enqueueAnnouncement(
  boss: JobQueue,
  input: {
    item: Pick<Announcement, "subject" | "body">;
    person: Person;
    company: { sender: CompanySender; portalUrl: string };
    stopUrl: string;
  },
  options: { db?: Executor } = {},
): Promise<void> {
  const { item, person, company, stopUrl } = input;
  await enqueueEmail(
    boss,
    {
      to: person.email,
      sender: company.sender,
      expiresAt: new Date(Date.now() + DELIVERY_WINDOW_MS).toISOString(),
      template: {
        kind: "announcement",
        name: person.name.trim() || "there",
        companyName: company.sender.name,
        subject: item.subject,
        body: item.body,
        actionUrl: company.portalUrl,
        stopUrl,
      },
    },
    options,
  );
}

/** Where a person stops a company's announcements. */
export const stopUrlOf = (webUrl: string, token: string) =>
  new URL(`/unsubscribe?token=${token}`, webUrl).href;

/**
 * One page of an announcement: queues the next people's emails and the
 * page after, in one transaction, so a retried page never emails anyone
 * twice.
 */
export async function announcementStep(
  deps: { db: Database; boss: JobQueue; webUrl: string },
  input: { announcementId: string; after: string | null },
): Promise<void> {
  await deps.db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(announcements)
      .where(eq(announcements.id, input.announcementId));
    if (!item) return;
    const page = await nextAnnouncementRecipients(tx, item, input.after);
    if (!page.length) return;
    const tokens = await stopTokens(
      tx,
      item.workspaceId,
      page.map((person) => person.id),
    );
    const company = await companyEmails(tx, {
      workspaceId: item.workspaceId,
      webUrl: deps.webUrl,
    });
    for (const person of page)
      await enqueueAnnouncement(
        deps.boss,
        {
          item,
          person,
          company,
          stopUrl: stopUrlOf(deps.webUrl, tokens.get(person.id) ?? ""),
        },
        { db: transactionDb(tx) },
      );
    const last = page.at(-1);
    if (page.length === ANNOUNCEMENT_PAGE && last)
      await deps.boss.send(
        jobs.announcementSend.name,
        { announcementId: item.id, after: last.id },
        { db: transactionDb(tx) },
      );
  });
}
