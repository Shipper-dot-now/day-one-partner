import { z } from "@hono/zod-openapi";

export const AnnouncementJson = z
  .object({
    id: z.uuid(),
    /** Null: it went to every program's affiliates. */
    programId: z.uuid().nullable(),
    programName: z.string().nullable(),
    subject: z.string(),
    body: z.string(),
    /** How many people it went to. */
    recipients: z.number().int(),
    sentBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Announcement");

export const NewAnnouncementJson = z
  .object({
    subject: z.string().trim().min(1).max(150),
    /** Plain text; a blank line starts a new paragraph. */
    body: z.string().trim().min(1).max(10_000),
    /** One program's affiliates; left out for every program's. */
    programId: z.uuid().nullable().optional(),
    /** Send only to yourself, to see how it looks. Nothing is recorded. */
    test: z.boolean().optional(),
  })
  .openapi("NewAnnouncement");

export const AnnouncementSentJson = z
  .object({
    /** Null for a test. */
    announcement: AnnouncementJson.nullable(),
    recipients: z.number().int(),
  })
  .openapi("AnnouncementSent");

export const AudienceJson = z
  .object({ recipients: z.number().int() })
  .openapi("AnnouncementAudience");

export const SubscriptionJson = z
  .object({ companyName: z.string(), subscribed: z.boolean() })
  .openapi("AnnouncementSubscription");
