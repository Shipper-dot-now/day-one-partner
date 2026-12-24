import { parseReferralToken } from "@dop/core";
import {
  affiliates,
  clicks,
  type Executor,
  lockWorkspaceMoney,
  type PaymentProvider,
  programs,
  referralCodes,
  referrals,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import {
  importedSignupCredit,
  linkImportedSignup,
} from "./imported-signup-credit.ts";
import {
  type PromotionCreditInput,
  promotionCredit,
} from "./promotion-code.ts";
import { type FirstPayment, signupCredit } from "./signup-credit.ts";

type Credit = {
  affiliateId: string;
  programId: string;
  clickId: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** Browsers keep a click a little past the cookie window; allow for it. */
const CLICK_GRACE_MS = DAY_MS;

/**
 * The approved affiliate a referral value points to, in this workspace,
 * and when the visitor clicked (null for a bare code). A click older than
 * its program's cookie window at the time of the sale credits nobody, as
 * the browser would have forgotten it.
 */
export async function creditFor(
  db: Executor,
  input: { workspaceId: string; value: string | null; at: Date },
): Promise<(Credit & { clickedAt: Date | null }) | null> {
  const token = parseReferralToken(input.value);
  if (!token) return null;
  const approved = eq(affiliates.status, "approved");

  if (token.kind === "click") {
    const [click] = await db
      .select({
        affiliateId: clicks.affiliateId,
        programId: clicks.programId,
        clickId: clicks.id,
        clickedAt: clicks.createdAt,
        cookieDays: programs.cookieDays,
      })
      .from(clicks)
      .innerJoin(affiliates, eq(affiliates.id, clicks.affiliateId))
      .innerJoin(programs, eq(programs.id, clicks.programId))
      .where(
        and(
          eq(clicks.id, token.clickId),
          eq(clicks.workspaceId, input.workspaceId),
          approved,
        ),
      );
    if (!click) return null;
    const { cookieDays, ...credit } = click;
    const window = cookieDays * DAY_MS + CLICK_GRACE_MS;
    return input.at.getTime() - click.clickedAt.getTime() > window
      ? null
      : credit;
  }
  const [code] = await db
    .select({
      affiliateId: affiliates.id,
      programId: affiliates.programId,
    })
    .from(referralCodes)
    .innerJoin(affiliates, eq(affiliates.id, referralCodes.affiliateId))
    .where(
      and(
        eq(referralCodes.workspaceId, input.workspaceId),
        eq(referralCodes.code, token.code),
        approved,
      ),
    );
  return code ? { ...code, clickId: null, clickedAt: null } : null;
}

export type SaleInput = {
  workspaceId: string;
  livemode: boolean;
  /** client_reference_id or metadata.dop_referral, as Stripe holds it. */
  referral: string | null;
  stripeCustomerId: string | null;
  stripePaymentIntentId: string | null;
  /** A Paddle or Polar customer, in place of Stripe's ids. */
  providerCustomer?: ProviderCustomer | undefined;
  source: "checkout" | "customer_metadata" | "subscription_metadata";
  providerEventId: string;
  /** When Stripe recorded the event carrying the referral. */
  at: Date;
  promotion?: Omit<PromotionCreditInput, "workspaceId" | "livemode">;
  /**
   * The paying customer's email, matched against sign-ups the tracking
   * script reported when nothing else names an affiliate.
   */
  email?: string | null;
  /**
   * The billing tool's ID for the customer, as Chargebee labels the Stripe
   * customers it creates, matched against imported sign-ups.
   */
  billingReference?: string | null;
  /** The customer's first payment, for a sign-up to be checked against. */
  firstPayment?: FirstPayment | undefined;
};

export type ProviderCustomer = {
  provider: PaymentProvider;
  customerId: string;
};

export type AttributionOutcome =
  | "attributed"
  | "already_attributed"
  | "no_referral"
  | "unknown_referral";

/**
 * Who a sale credits, in order: the click or code Stripe carried, the
 * affiliate's promotion code, a sign-up under the customer's email, then
 * an imported sign-up who never paid at the old platform, under the
 * customer's billing ID or email.
 */
export async function findCredit(db: Executor, input: SaleInput) {
  const { workspaceId, at } = input;
  const link = await creditFor(db, { workspaceId, value: input.referral, at });
  if (link) return { ...link, source: input.source };
  const promotion = input.promotion
    ? await promotionCredit(db, {
        ...input.promotion,
        workspaceId,
        livemode: input.livemode,
      })
    : null;
  if (promotion) {
    return { ...promotion, clickedAt: null, source: "promotion_code" as const };
  }
  const signup = input.email
    ? await signupCredit(db, {
        workspaceId,
        email: input.email,
        at,
        firstPayment: input.firstPayment,
      })
    : null;
  if (signup) return { ...signup, source: "signup" as const };
  // Imports match Stripe customers only.
  if (input.providerCustomer) return null;
  const imported = await importedSignupCredit(db, {
    workspaceId,
    livemode: input.livemode,
    email: input.email ?? null,
    billingReference: input.billingReference ?? null,
    at,
  });
  return imported
    ? { ...imported, clickedAt: null, source: "import" as const }
    : null;
}

type Subject = Pick<
  SaleInput,
  "stripeCustomerId" | "stripePaymentIntentId" | "providerCustomer"
>;

/** The referrals of one customer, or of one guest's payment. */
function sameCustomer(input: Subject) {
  const { providerCustomer, stripeCustomerId } = input;
  if (providerCustomer)
    return and(
      eq(referrals.provider, providerCustomer.provider),
      eq(referrals.providerCustomerId, providerCustomer.customerId),
    );
  return stripeCustomerId
    ? eq(referrals.stripeCustomerId, stripeCustomerId)
    : eq(referrals.stripePaymentIntentId, input.stripePaymentIntentId ?? "");
}

/** The referral a customer (or a guest payment) already has, if any. */
export async function existingReferral(
  db: Executor,
  input: Subject & Pick<SaleInput, "workspaceId" | "livemode">,
) {
  const [existing] = await db
    .select({ affiliateId: referrals.affiliateId })
    .from(referrals)
    .where(
      and(
        eq(referrals.workspaceId, input.workspaceId),
        eq(referrals.livemode, input.livemode),
        sameCustomer(input),
      ),
    );
  return existing ?? null;
}

/**
 * Credits a customer (or a guest payment) to the affiliate whose click or
 * code Stripe carried, whose promotion code they used, or whose link they
 * signed up through. The first credit wins and is never replaced: a later
 * checkout through someone else's link doesn't move an existing customer.
 */
export async function attributeSale(
  db: Executor,
  input: SaleInput,
): Promise<AttributionOutcome> {
  if (
    !input.referral &&
    !input.promotion &&
    !input.email &&
    !input.billingReference
  ) {
    return "no_referral";
  }
  if (
    !input.providerCustomer &&
    !input.stripeCustomerId &&
    !input.stripePaymentIntentId
  ) {
    return "no_referral";
  }
  await lockWorkspaceMoney(db, input.workspaceId);
  if (await existingReferral(db, input)) return "already_attributed";
  const found = await findCredit(db, input);
  if (!found) return "unknown_referral";
  const { clickedAt, source, ...rest } = found;
  const { importedCustomerId, ...credit } = {
    importedCustomerId: null,
    ...rest,
  };

  const inserted = await db
    .insert(referrals)
    .values({
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      ...(input.providerCustomer
        ? {
            provider: input.providerCustomer.provider,
            providerCustomerId: input.providerCustomer.customerId,
          }
        : {
            stripeCustomerId: input.stripeCustomerId,
            stripePaymentIntentId: input.stripePaymentIntentId,
          }),
      source,
      providerEventId: input.providerEventId,
      // A click comes before the sale; the earlier time guards clock skew.
      referredAt: clickedAt && clickedAt < input.at ? clickedAt : input.at,
      ...credit,
    })
    .onConflictDoNothing()
    .returning({ id: referrals.id });
  const [referral] = inserted;
  if (!referral) return "already_attributed";
  if (importedCustomerId)
    await linkImportedSignup(db, {
      importedCustomerId,
      referralId: referral.id,
      stripeCustomerId: input.stripeCustomerId,
    });
  return "attributed";
}
