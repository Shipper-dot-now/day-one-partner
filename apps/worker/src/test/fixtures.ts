import {
  affiliates,
  clicks,
  type Database,
  programs,
  providerEvents,
  referralCodes,
  stripeConnections,
} from "@dop/db";
import { seedWorkspace } from "@dop/db/testing";

export const ACCOUNT = "acct_merchant";

/**
 * A workspace connected to Stripe account ACCOUNT, with a program and one
 * affiliate holding the code "ada" and one recorded click.
 */
export async function seedProgram(
  db: Database,
  options: {
    status?: "approved" | "pending" | "suspended";
    program?: Partial<typeof programs.$inferInsert>;
    clickIpHash?: string | null;
    /** Where the click landed, with its query, e.g. an ad's gclid. */
    clickLandingUrl?: string | null;
    clickedDaysAgo?: number;
  } = {},
) {
  const { status = "approved", clickIpHash = null } = options;
  const { workspaceId, userId } = await seedWorkspace(db);
  await db.insert(stripeConnections).values({
    workspaceId,
    stripeAccountId: ACCOUNT,
    livemode: false,
    method: "restricted_key",
    apiKeyCiphertext: "v1.x.x.x",
  });
  const [program] = await db
    .insert(programs)
    .values({
      workspaceId,
      name: "Acme Partners",
      slug: `acme-${crypto.randomUUID().slice(0, 8)}`,
      websiteUrl: "https://acme.example",
      commissionType: "percentage",
      commissionBasisPoints: 2_000,
      ...options.program,
    })
    .returning();
  if (!program) throw new Error("no program");
  const [affiliate] = await db
    .insert(affiliates)
    .values({ workspaceId, programId: program.id, userId, status })
    .returning();
  if (!affiliate) throw new Error("no affiliate");
  const [code] = await db
    .insert(referralCodes)
    .values({ workspaceId, affiliateId: affiliate.id, code: "ada" })
    .returning();
  if (!code) throw new Error("no code");
  const [click] = await db
    .insert(clicks)
    .values({
      workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      referralCodeId: code.id,
      ipHash: clickIpHash,
      landingUrl: options.clickLandingUrl ?? null,
      createdAt: new Date(
        Date.now() - (options.clickedDaysAgo ?? 0) * 86_400_000,
      ),
    })
    .returning();
  if (!click) throw new Error("no click");
  return { workspaceId, userId, program, affiliate, click };
}

/** Stores a Stripe event from ACCOUNT as the webhook or fetcher would. */
export async function storeEvent(
  db: Database,
  {
    type,
    object,
    created = object.created,
  }: {
    type: string;
    object: Record<string, unknown>;
    /** When Stripe recorded the event, in seconds, if not the object's age. */
    created?: unknown;
  },
) {
  const [row] = await db
    .insert(providerEvents)
    .values({
      provider: "stripe",
      providerEventId: `evt_${crypto.randomUUID()}`,
      providerAccountId: ACCOUNT,
      livemode: false,
      type,
      // Like most of Stripe's, the event is as old as the object it reports.
      payload: {
        type,
        ...(typeof created === "number" && { created }),
        data: { object },
      },
    })
    .returning();
  if (!row) throw new Error("no event row");
  return row;
}

export async function addBea(
  db: Database,
  { workspaceId, program }: Awaited<ReturnType<typeof seedProgram>>,
) {
  const { userId } = await seedWorkspace(db);
  const [bea] = await db
    .insert(affiliates)
    .values({ workspaceId, userId, programId: program.id, status: "approved" })
    .returning();
  if (!bea) throw new Error("Missing affiliate");
  await db
    .insert(referralCodes)
    .values({ workspaceId, affiliateId: bea.id, code: "bea" });
  return bea;
}
