import { affiliates, createDb, programs, referrals, user } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";

/**
 * Two approved affiliates, one of whom already has customer cus_taken.
 * The e2e API talks to no Stripe account, so a new credit stops at
 * "Connect Stripe first"; the API suite covers the Stripe lookup.
 */
export async function seedCreditCustomer(workspaceId: string) {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const [program] = await db
      .insert(programs)
      .values({
        workspaceId,
        name: "Credit Partners",
        slug: `credit-${crypto.randomUUID()}`,
        websiteUrl: "https://credit.example",
        commissionType: "percentage",
        commissionBasisPoints: 2000,
      })
      .returning();
    if (!program) throw new Error("missing program");
    const people = [
      { name: "Credit Partner", owns: null },
      { name: "Earlier Partner", owns: "cus_taken" },
    ];
    for (const person of people) {
      const userId = crypto.randomUUID();
      await db.insert(user).values({
        id: userId,
        name: person.name,
        email: `${userId}@credit.test`,
      });
      const [affiliate] = await db
        .insert(affiliates)
        .values({
          workspaceId,
          programId: program.id,
          userId,
          status: "approved",
        })
        .returning();
      if (!affiliate) throw new Error("missing affiliate");
      if (person.owns)
        await db.insert(referrals).values({
          workspaceId,
          programId: program.id,
          affiliateId: affiliate.id,
          livemode: false,
          stripeCustomerId: person.owns,
          source: "checkout",
        });
    }
  } finally {
    await close();
  }
}
