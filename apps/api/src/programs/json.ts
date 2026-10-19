import { z } from "@hono/zod-openapi";

/** Money crosses the API as an integer string of minor units, never a float. */
export const MoneyJson = z
  .object({
    amount: z.string().regex(/^-?\d+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .openapi("Money");

export const CommissionRuleJson = z
  .object({
    reward: z.discriminatedUnion("type", [
      z.object({
        type: z.literal("percentage"),
        basisPoints: z.int().openapi({ description: "2000 = 20%" }),
      }),
      z.object({ type: z.literal("flat"), amount: MoneyJson }),
    ]),
    duration: z.discriminatedUnion("type", [
      z.object({ type: z.literal("once") }),
      z.object({ type: z.literal("months"), months: z.int() }),
      z.object({ type: z.literal("lifetime") }),
    ]),
  })
  .openapi("CommissionRule");

const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .min(3)
  .max(48);

const settings = {
  name: z.string().trim().min(1).max(100),
  slug,
  websiteUrl: z.url({ protocol: /^https?$/ }),
  approval: z.enum(["auto", "manual"]),
  attribution: z.enum(["last_click", "first_click"]),
  cookieDays: z.int().min(1).max(365),
  holdDays: z.int().min(0).max(365),
  commission: CommissionRuleJson,
};

export const ProgramJson = z
  .object({
    id: z.uuid(),
    ...settings,
    signupUrl: z.url(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Program");

export const NewProgramJson = z
  .object({
    ...settings,
    approval: settings.approval.default("manual"),
    attribution: settings.attribution.default("last_click"),
    cookieDays: settings.cookieDays.default(60),
    holdDays: settings.holdDays.default(30),
  })
  .openapi("NewProgram");

export const ProgramChangesJson = z
  .object(settings)
  .partial()
  .openapi("ProgramChanges");

const affiliateStatus = z.enum([
  "pending",
  "approved",
  "rejected",
  "suspended",
]);

/** An affiliate as the company sees them. */
export const AffiliateJson = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    status: affiliateStatus,
    applicationNote: z.string().nullable(),
    codes: z.array(z.string()),
    appliedAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
  })
  .openapi("Affiliate");

/** What the public sign-up page shows about a program. */
export const PublicProgramJson = z
  .object({
    name: z.string(),
    companyName: z.string(),
    websiteUrl: z.url(),
    approval: z.enum(["auto", "manual"]),
    commission: CommissionRuleJson,
  })
  .openapi("PublicProgram");

/** A program the signed-in user has joined or applied to. */
export const MembershipJson = z
  .object({
    id: z.uuid(),
    status: affiliateStatus,
    program: z.object({
      name: z.string(),
      slug: z.string(),
      companyName: z.string(),
      commission: CommissionRuleJson,
    }),
    /** Shareable links; empty until the company approves the affiliate. */
    links: z.array(z.object({ code: z.string(), url: z.url() })),
  })
  .openapi("Membership");
