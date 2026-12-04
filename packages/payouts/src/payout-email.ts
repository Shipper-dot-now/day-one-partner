import { formatMoney, money } from "@dop/core";
import {
  affiliates,
  companyEmails,
  type Executor,
  type Payout,
  user,
} from "@dop/db";
import { enqueueEmail, type JobQueue, transactionDb } from "@dop/queue";
import { eq, inArray } from "drizzle-orm";

export type PayoutEmailDeps = { boss: JobQueue; webUrl: string };

const NOTIFICATION_TTL_MS = 3 * 24 * 3600_000;
const methodNames = { paypal: "PayPal", wise: "Wise" } as const;

/**
 * Tells each promoter their payout was sent, to their account's email (not
 * the payment address), queued with the change that marked it paid.
 */
export async function queuePayoutSentEmails(
  tx: Executor,
  deps: PayoutEmailDeps,
  input: { workspaceId: string; paid: Payout[]; now: Date },
): Promise<void> {
  if (input.paid.length === 0) return;
  const company = await companyEmails(tx, {
    workspaceId: input.workspaceId,
    webUrl: deps.webUrl,
  });
  const people = await tx
    .select({ affiliateId: affiliates.id, name: user.name, email: user.email })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      inArray(
        affiliates.id,
        input.paid.map((payout) => payout.affiliateId),
      ),
    );
  const byAffiliate = new Map(people.map((p) => [p.affiliateId, p]));
  const expiresAt = new Date(
    input.now.getTime() + NOTIFICATION_TTL_MS,
  ).toISOString();
  for (const payout of input.paid) {
    const person = byAffiliate.get(payout.affiliateId);
    if (!person) throw new Error("Promoter of a payout missing");
    await enqueueEmail(
      deps.boss,
      {
        to: person.email,
        expiresAt,
        sender: company.sender,
        template: {
          kind: "payout-sent",
          name: person.name,
          companyName: company.sender.name,
          amount: formatMoney(money(payout.amount, payout.currency)),
          method: methodNames[payout.method],
          actionUrl: company.portalUrl,
        },
      },
      { db: transactionDb(tx) },
    );
  }
}
