import { z } from "zod";

const actionUrl = z.url().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
  );
}, "Email links must use HTTP or HTTPS without credentials");

/** Add a named template here and its copy in templates.ts for each new use. */
export const emailSchema = z.object({
  to: z.email(),
  expiresAt: z.iso.datetime(),
  template: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("migration-finished"),
      source: z.string(),
      needsReview: z.boolean(),
      actionUrl,
    }),
    z.object({ kind: z.literal("verification"), name: z.string(), actionUrl }),
    z.object({
      kind: z.literal("affiliate-approved"),
      name: z.string(),
      programName: z.string(),
      actionUrl,
    }),
    z.object({
      kind: z.literal("password-reset"),
      name: z.string(),
      actionUrl,
    }),
    z.object({
      kind: z.literal("invitation"),
      workspaceName: z.string(),
      inviterName: z.string(),
      actionUrl,
    }),
    z.object({
      kind: z.literal("application-received"),
      programName: z.string(),
      applicantName: z.string(),
      actionUrl,
    }),
    z.object({
      kind: z.literal("commission-earned"),
      name: z.string(),
      programName: z.string(),
      /** Already formatted, e.g. "$29.40". */
      amount: z.string(),
      sales: z.number().int().positive(),
      actionUrl,
    }),
    z.object({
      kind: z.literal("payout-sent"),
      name: z.string(),
      companyName: z.string(),
      amount: z.string(),
      method: z.enum(["PayPal", "Wise"]),
      actionUrl,
    }),
    z.object({
      kind: z.literal("payouts-due"),
      workspaceName: z.string(),
      promoters: z.number().int().positive(),
      /** Already formatted; several currencies are joined, "$120.00 and €40.00". */
      amount: z.string(),
      actionUrl,
    }),
  ]),
});

/** Kinds whose link stops working, so the email says when. */
export const EXPIRING_KINDS: ReadonlySet<Email["template"]["kind"]> = new Set([
  "verification",
  "password-reset",
  "invitation",
]);

export type Email = z.infer<typeof emailSchema>;
export type Mailer = { send: (email: Email) => Promise<void> };
export type RenderedEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
};
export type EmailTransport = { send: (email: RenderedEmail) => Promise<void> };
