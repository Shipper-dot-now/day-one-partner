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
  /**
   * The company an email to an affiliate is about: it's sent in its name,
   * with its logo and colour. Absent for our own account emails.
   */
  sender: z
    .object({
      name: z.string().min(1).max(200),
      logoUrl: actionUrl.nullable(),
      color: z
        .string()
        .regex(/^#[0-9a-f]{6}$/)
        .nullable(),
      textColor: z.enum(["#000000", "#ffffff"]).nullable(),
    })
    .optional(),
  /**
   * The fee this email tells an owner about: delivering it is what allows
   * the charge (the worker's email job records it).
   */
  announcesFee: z
    .object({
      workspaceId: z.string().min(1),
      livemode: z.boolean(),
      month: z.string(),
    })
    .optional(),
  template: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("migration-finished"),
      source: z.string(),
      needsReview: z.boolean(),
      actionUrl,
    }),
    z.object({ kind: z.literal("verification"), name: z.string(), actionUrl }),
    /**
     * The code that confirms a new account's email, to type in, and a link
     * that opens the page with it filled in.
     */
    z.object({
      kind: z.literal("verification-code"),
      name: z.string(),
      code: z.string().regex(/^\d{6}$/),
      actionUrl,
    }),
    z.object({
      kind: z.literal("payout-details-code"),
      name: z.string(),
      code: z.string().regex(/^\d{6}$/),
      /** Where the money would go, as the affiliate typed it. */
      destination: z.string(),
      actionUrl,
    }),
    z.object({
      /** Signs an affiliate in to one company's portal on its own domain. */
      kind: z.literal("site-sign-in-code"),
      companyName: z.string(),
      code: z.string().regex(/^\d{6}$/),
      actionUrl,
    }),
    z.object({
      kind: z.literal("affiliate-approved"),
      name: z.string(),
      programName: z.string(),
      actionUrl,
    }),
    /** A company moved its affiliate program here from another platform. */
    z.object({
      kind: z.literal("program-moved"),
      name: z.string(),
      companyName: z.string(),
      actionUrl,
    }),
    /** A company's own message to its affiliates, written in its dashboard. */
    z.object({
      kind: z.literal("announcement"),
      name: z.string(),
      companyName: z.string(),
      subject: z.string().min(1).max(150),
      /** Plain text; blank lines separate paragraphs. */
      body: z.string().min(1).max(10_000),
      actionUrl,
      /** Where the person stops this company's announcements. */
      stopUrl: actionUrl,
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
      /** bank: managed payouts, paid to their bank account. */
      method: z.enum(["PayPal", "Wise", "bank"]),
      actionUrl,
    }),
    z.object({
      kind: z.literal("billing"),
      /**
       * upcoming: a fee will be charged; charged: it went through; the
       * rest follow a problem.
       */
      notice: z.enum([
        "upcoming",
        "charged",
        "failed",
        "locks_soon",
        "locked",
        "pauses_soon",
        "paused",
        "resolved",
      ]),
      problem: z
        .enum(["card_required", "card_needed", "payment_failed", "fee_unpaid"])
        .nullable(),
      workspaceName: z.string(),
      /** Already formatted: the fee, "$49.00", and its month, "October 2026". */
      amount: z.string().nullable(),
      month: z.string().nullable(),
      /** Already formatted: when the workspace locks and tracking pauses. */
      locksOn: z.string().nullable(),
      pausesOn: z.string().nullable(),
      /** upcoming: the day we'll charge, already formatted. */
      chargedOn: z.string().nullish(),
      /** upcoming, on MRR terms: the month that closed over the limit. */
      closedMonth: z.string().nullish(),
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
  "verification-code",
  "payout-details-code",
  "site-sign-in-code",
  "password-reset",
  "invitation",
]);

export type Email = z.infer<typeof emailSchema>;
/** An email's words, before they're laid out. */
export type EmailCopy = {
  subject: string;
  title: string;
  introduction: string;
  action: string;
  note: string;
  /** The small line above the title; "YOUR ACCOUNT" when left out. */
  eyebrow?: string;
  /** Paragraphs after the introduction, as the sender wrote them. */
  paragraphs?: string[];
  /** A link under the note to stop this kind of email. */
  stop?: { url: string; label: string };
};
export type Mailer = { send: (email: Email) => Promise<void> };
export type RenderedEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** The sender's display name in place of ours, for a company's email. */
  fromName?: string;
};
export type EmailTransport = { send: (email: RenderedEmail) => Promise<void> };
