import {
  type Commission,
  type Executor,
  lockWorkspaceMoney,
  type PaymentProvider,
  referrals,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { explicitCredit } from "./explicit-credit.ts";
import {
  importedSignupCredit,
  linkImportedSignup,
} from "./imported-signup-credit.ts";
import type { PromotionCreditInput } from "./promotion-code.ts";
import { precedesCredit, retireAwards } from "./referral-order.ts";
import {
  type FirstPayment,
  rememberUnmatched,
  signupCredit,
} from "./signup-credit.ts";

export type SaleInput = {
  workspaceId: string;
  livemode: boolean;
  referral: string | null;
  fallbackReferrals?: string[] | undefined;
  stripeCustomerId: string | null;
  stripePaymentIntentId: string | null;
  stripeInvoiceId?: string | null;
  /** Whether each past Stripe payment was a standalone charge. */
  pastCharges?: ReadonlyMap<string, boolean> | undefined;
  /** A Paddle or Polar customer, in place of Stripe's ids. */
  providerCustomer?: ProviderCustomer | undefined;
  paidAt?: Date | null;
  source: "checkout" | "customer_metadata" | "subscription_metadata";
  providerEventId: string;
  /** When Stripe recorded the event carrying the referral. */
  at: Date;
  promotion?: Omit<PromotionCreditInput, "workspaceId" | "livemode">;
  /** Matched against sign-ups when nothing else names an affiliate. */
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
  | { reassigned: Commission[] }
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
  const explicit = await explicitCredit(db, input);
  if (explicit) return explicit;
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
    .select()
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
 * signed up through. The earliest eligible sale wins: a later
 * checkout through someone else's link doesn't move an existing customer.
 */
export async function attributeSale(
  db: Executor,
  input: SaleInput,
): Promise<AttributionOutcome> {
  if (!hasSubjectAndEvidence(input)) return "no_referral";
  await lockWorkspaceMoney(db, input.workspaceId);
  const existing = await existingReferral(db, input);
  if (existing && !(await precedesCredit(db, existing, input)))
    return "already_attributed";
  const found = await findCredit(db, input);
  if (!found) return rememberUnmatched(db, input, existing);
  const { clickedAt, source, ...rest } = found;
  const { importedCustomerId, ...credit } = {
    importedCustomerId: null,
    ...rest,
  };

  const values = {
    promotionCodeAssignmentId: null,
    workspaceId: input.workspaceId,
    livemode: input.livemode,
    ...subjectColumns(input),
    source,
    providerEventId: input.providerEventId,
    // A click comes before the sale; the earlier time guards clock skew.
    referredAt: clickedAt && clickedAt < input.at ? clickedAt : input.at,
    ...credit,
  };
  if (existing) {
    if (importedCustomerId) return "already_attributed";
    const reassigned =
      existing.affiliateId !== credit.affiliateId
        ? await retireAwards(db, existing, input.providerEventId)
        : null;
    await db.update(referrals).set(values).where(eq(referrals.id, existing.id));
    return reassigned ? { reassigned } : "attributed";
  }
  const inserted = await db
    .insert(referrals)
    .values(values)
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

function hasSubjectAndEvidence(input: SaleInput) {
  return (
    Boolean(
      input.referral ||
        input.fallbackReferrals?.length ||
        input.promotion ||
        input.email ||
        input.billingReference,
    ) &&
    Boolean(
      input.providerCustomer ||
        input.stripeCustomerId ||
        input.stripePaymentIntentId,
    )
  );
}

function subjectColumns(input: Subject) {
  return input.providerCustomer
    ? {
        provider: input.providerCustomer.provider,
        providerCustomerId: input.providerCustomer.customerId,
      }
    : {
        stripeCustomerId: input.stripeCustomerId,
        stripePaymentIntentId: input.stripePaymentIntentId,
      };
}
