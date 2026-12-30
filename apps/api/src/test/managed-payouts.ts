import {
  type Database,
  managedPayoutRecipients,
  managedPayoutTaxForms,
} from "@dop/db";
import { savePayoutAccount } from "@dop/payouts";
import type { ManagedPayouts, PayoutSender } from "@dop/providers";
import type { TokenCipher } from "@dop/stripe";
import { and, eq } from "drizzle-orm";

/**
 * A stand-in for the private managed payouts package: the contract only,
 * backed by the public tables, so the public routes can be tested without
 * it. 3% with a 1.00 USD minimum, USD only, three countries.
 */
export function fakeManagedPayouts(input: {
  db: Database;
  cipher: TokenCipher;
  sender?: PayoutSender;
}): ManagedPayouts {
  const { db, cipher } = input;
  const fee = (amount: bigint) => {
    const percent = (amount * 300n) / 10_000n;
    return percent < 100n ? 100n : percent;
  };
  return {
    terms: {
      feeBasisPoints: 300,
      minimumFee: { USD: 100n },
      currencies: ["USD"],
      countries: ["US", "GB", "DE"],
    },
    quote: (rows) => {
      const sums = new Map<string, { amount: bigint; fee: bigint }>();
      for (const row of rows) {
        const sum = sums.get(row.currency) ?? { amount: 0n, fee: 0n };
        sums.set(row.currency, {
          amount: sum.amount + row.amount,
          fee: sum.fee + fee(row.amount),
        });
      }
      return [...sums].map(([currency, sum]) => ({
        currency,
        ...sum,
        total: sum.amount + sum.fee,
      }));
    },
    sender: () => input.sender ?? null,
    funding: {
      start: ({ workspaceId }) =>
        Promise.resolve({ url: `https://pay.test/setup/${workspaceId}` }),
      finish: async ({ workspaceId, livemode, userId, sessionId, now }) => {
        if (sessionId === "declined")
          return { ok: false, reason: "Your card was declined." };
        await savePayoutAccount(db, {
          workspaceId,
          provider: "managed",
          livemode,
          cipher,
          userId,
          accountId: "cus_fake",
          accountName: "Visa ending 4242",
          credentials: { customerId: "cus_fake", paymentMethodId: "pm_fake" },
          at: now,
        });
        return { ok: true };
      },
    },
    recipients: fakeRecipients(db, cipher),
  };
}

/** Promoters' side: set up at once, and a W-9 needs its tax id. */
function fakeRecipients(
  db: Database,
  cipher: TokenCipher,
): ManagedPayouts["recipients"] {
  return {
    view: async ({ userId, livemode, now }) => {
      const [recipient] = await db
        .select()
        .from(managedPayoutRecipients)
        .where(
          and(
            eq(managedPayoutRecipients.userId, userId),
            eq(managedPayoutRecipients.livemode, livemode),
          ),
        );
      const [form] = await db
        .select()
        .from(managedPayoutTaxForms)
        .where(
          and(
            eq(managedPayoutTaxForms.userId, userId),
            eq(managedPayoutTaxForms.status, "on_file"),
          ),
        );
      const valid = form && (!form.expiresAt || form.expiresAt > now);
      return {
        status: recipient?.status ?? "none",
        country: recipient?.country ?? null,
        requirements: recipient?.requirements ?? null,
        taxForm: valid ? form : null,
        ready: recipient?.status === "active" && Boolean(valid),
      };
    },
    onboard: async ({ userId, livemode, country }) => {
      if (!["US", "GB", "DE"].includes(country))
        return { ok: false, reason: "country_not_supported" };
      // Set up at once: the fake has no onboarding to finish.
      await db
        .insert(managedPayoutRecipients)
        .values({
          userId,
          livemode,
          externalId: `acct_${userId}`,
          country,
          status: "active",
        })
        .onConflictDoNothing();
      return { ok: true, url: `https://pay.test/onboard/${userId}` };
    },
    submitTaxForm: async ({ userId, form, now }) => {
      if (form.formType === "W-9" && !form.taxId)
        return { ok: false, problems: ["Enter your SSN or EIN."] };
      await db
        .update(managedPayoutTaxForms)
        .set({ status: "superseded", supersededAt: now })
        .where(
          and(
            eq(managedPayoutTaxForms.userId, userId),
            eq(managedPayoutTaxForms.status, "on_file"),
          ),
        );
      await db.insert(managedPayoutTaxForms).values({
        userId,
        formType: form.formType,
        legalName: form.legalName,
        country: form.country,
        taxIdLast4: form.taxId?.slice(-4) ?? null,
        signedAt: now,
        payloadCiphertext: cipher.encrypt(JSON.stringify(form)),
      });
      return { ok: true };
    },
  };
}

/** A W-9 that the fake accepts. */
export const w9 = {
  formType: "W-9",
  legalName: "Ada Lovelace",
  businessName: null,
  entityType: "individual",
  country: "US",
  address: {
    line1: "1 Main St",
    line2: null,
    city: "Springfield",
    region: "IL",
    postalCode: "62701",
    country: "US",
  },
  taxId: "123-45-6789",
  dateOfBirth: null,
  signatureName: "Ada Lovelace",
  certified: true,
} as const;
