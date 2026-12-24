import { POST_BODY_MAX, POST_TITLE_MAX } from "@dop/core";
import { z } from "@hono/zod-openapi";
import { BrandJson } from "../brands/store.ts";
import { CommissionTotalsJson } from "../commissions/json.ts";
import { MoneyJson } from "../lib/money-json.ts";
import { ProgramFileJson } from "./file-json.ts";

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
    initialReward: z
      .object({
        basisPoints: z.int().min(1).max(10_000),
        payments: z.int().min(1).max(10_000).openapi({
          description:
            "Successful positive customer payments receiving the initial rate, including refunded and reward-ineligible sales; independent of webhook delivery and commission approval.",
        }),
      })
      .optional(),
  })
  .openapi("CommissionRule");

/** From `customers` paying customers on, affiliates earn `basisPoints`. */
export const CommissionTierJson = z
  .object({
    customers: z.int().openapi({
      description:
        "Paying customers the affiliate has brought: referred customers with a commission that wasn't rejected, plus imported customers who paid.",
    }),
    basisPoints: z.int().openapi({ description: "2500 = 25%" }),
  })
  .openapi("CommissionTier");

const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .min(3)
  .max(48);

/** An amount above zero, in minor units, with its currency. */
const PositiveMoney = z.object({
  amount: z.string().regex(/^[1-9]\d{0,17}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

const settings = {
  name: z.string().trim().min(1).max(100),
  slug,
  websiteUrl: z.url({ protocol: /^https?$/ }),
  approval: z.enum(["auto", "manual"]),
  attribution: z.enum(["last_click", "first_click"]),
  cookieDays: z.int().min(1).max(365),
  holdDays: z.int().min(0).max(365),
  customerCouponId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,255}$/)
    .nullable()
    .openapi({
      description:
        "A Stripe coupon ID referred customers get. The company's checkout applies it when there's a referral.",
    }),
  commission: CommissionRuleJson,
  commissionTiers: z.array(CommissionTierJson).nullable().openapi({
    description:
      "Performance tiers for percentage commissions, fewest customers first: the recurring rate rises to the highest tier the affiliate has reached. Null for none. An initial rate still applies to each customer's first payments; a custom rate replaces the tiers.",
  }),
  reviewAbove: PositiveMoney.nullable().openapi({
    description:
      "A commission larger than this, in minor units of this currency, is held for review instead of being approved on its own. Null for no limit.",
  }),
  paidAdReferrals: z.enum(["review", "allow"]).openapi({
    description:
      "Sales through an affiliate's paid ad (Google Ads and the like, often bidding on the company's brand): held for review, or paid like any other.",
  }),
  minimumPayout: PositiveMoney.nullable().openapi({
    description:
      "The least an affiliate must be owed, in minor units of this currency, before they're put in a payout. Null for no minimum. Balances in another currency have none.",
  }),
  commissionEmails: z.boolean().openapi({
    description:
      "Whether affiliates are emailed when they earn. Commissions earned while it's off are never announced.",
  }),
};

export const ProgramJson = z
  .object({
    id: z.uuid(),
    ...settings,
    signupUrl: z.url(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Program");

/** A program in the workspace's list, with how many affiliates it has. */
export const ProgramSummaryJson = ProgramJson.extend({
  affiliates: z.int().nonnegative().openapi({
    description: "Everyone who has joined or applied, whatever their status.",
  }),
}).openapi("ProgramSummary");

export const NewProgramJson = z
  .object({
    ...settings,
    approval: settings.approval.default("manual"),
    attribution: settings.attribution.default("last_click"),
    cookieDays: settings.cookieDays.default(60),
    holdDays: settings.holdDays.default(30),
    customerCouponId: settings.customerCouponId.default(null),
    commissionTiers: settings.commissionTiers.default(null),
    commissionEmails: settings.commissionEmails.default(true),
    minimumPayout: settings.minimumPayout.default(null),
    paidAdReferrals: settings.paidAdReferrals.default("review"),
    reviewAbove: settings.reviewAbove.default(null),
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
    /**
     * The affiliate's custom rate, which replaces the program's rule for the
     * commissions they earn from now on; null when they earn the program's.
     */
    commission: z.union([CommissionRuleJson, z.null()]),
  })
  .openapi("Affiliate");

export const AffiliatePageJson = z
  .object({
    affiliates: z.array(AffiliateJson),
    nextBefore: z.uuid().nullable(),
    total: z.int().nonnegative(),
    pending: z.int().nonnegative(),
  })
  .openapi("AffiliatePage");

/** What the public sign-up page shows about a program. */
export const PublicProgramJson = z
  .object({
    name: z.string(),
    companyName: z.string(),
    websiteUrl: z.url(),
    approval: z.enum(["auto", "manual"]),
    commission: CommissionRuleJson,
    brand: BrandJson,
  })
  .openapi("PublicProgram");

/** A ready-made post; `{link}` in the body is the promoter's own link. */
export const PromoPostJson = z
  .object({ id: z.uuid(), title: z.string(), body: z.string() })
  .openapi("PromoPost");

export const PromoPostInputJson = z
  .object({
    title: z.string().trim().min(1).max(POST_TITLE_MAX),
    body: z.string().trim().min(1).max(POST_BODY_MAX),
  })
  .openapi("PromoPostInput");

/** A program the signed-in user has joined or applied to. */
export const MembershipJson = z
  .object({
    id: z.uuid(),
    status: affiliateStatus,
    program: z.object({
      name: z.string(),
      slug: z.string(),
      companyName: z.string(),
      /** Links may point to any page of this site or its subdomains. */
      websiteUrl: z.url(),
      /** What this affiliate earns: their custom rate, else the program's. */
      commission: CommissionRuleJson,
      /** The program's performance tiers; null without any or under a custom rate. */
      commissionTiers: z.array(CommissionTierJson).nullable(),
    }),
    /** Paying customers as performance tiers count them; null without tiers. */
    payingCustomers: z.int().nonnegative().nullable(),
    /** Shareable links; empty until the company approves the affiliate. */
    links: z.array(z.object({ code: z.string(), url: z.url() })),
    /** What the affiliate has earned here, by currency. */
    earnings: z.array(CommissionTotalsJson),
    /** The company's ready-made posts; empty until approved. */
    posts: z.array(PromoPostJson),
    /** The company's banners and other files; empty until approved. */
    files: z.array(ProgramFileJson),
  })
  .openapi("Membership");
