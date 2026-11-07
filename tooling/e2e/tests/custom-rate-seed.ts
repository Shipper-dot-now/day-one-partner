import { affiliates, createDb, programs, user } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { eq } from "drizzle-orm";

/** A program paying 20% once, and the owner as one approved affiliate. */
export async function seedAffiliate(workspaceId: string, ownerEmail: string) {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const [owner] = await db
      .select()
      .from(user)
      .where(eq(user.email, ownerEmail));
    if (!owner) throw new Error("missing owner");
    const [program] = await db
      .insert(programs)
      .values({
        workspaceId,
        name: "Partners",
        slug: `rate-${crypto.randomUUID()}`,
        websiteUrl: "https://example.com",
        commissionType: "percentage",
        commissionBasisPoints: 2000,
      })
      .returning();
    if (!program) throw new Error("missing program");
    await db.insert(affiliates).values({
      workspaceId,
      programId: program.id,
      userId: owner.id,
      status: "approved",
    });
  } finally {
    await close();
  }
}
