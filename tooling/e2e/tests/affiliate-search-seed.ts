import { affiliates, createDb, user } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";

export async function seedSearchAffiliates(
  workspaceId: string,
  programId: string,
) {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    for (let i = 0; i < 52; i++) {
      const id = crypto.randomUUID();
      const name = i === 0 ? "Unique Applicant" : `Search Partner ${i}`;
      await db.insert(user).values({ id, name, email: `${id}@search.test` });
      await db.insert(affiliates).values({
        workspaceId,
        programId,
        userId: id,
        status: i === 0 ? "pending" : "approved",
      });
    }
  } finally {
    await close();
  }
}
