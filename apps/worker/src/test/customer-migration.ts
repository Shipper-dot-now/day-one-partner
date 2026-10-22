import { type Database, importedCustomers } from "@dop/db";
import { normalizeSourceCustomer } from "@dop/migrations/source-customers";
import { ACCOUNT, seedProgram } from "./fixtures.ts";
export async function prepareCustomer(
  db: Database,
  duration: "once" | "months" | "lifetime" = "lifetime",
) {
  const context = await seedProgram(db, {
    program: {
      commissionDuration: duration,
      commissionMonths: duration === "months" ? 3 : null,
      holdDays: 0,
    },
  });
  const profile = normalizeSourceCustomer({
    source: "firstpromoter",
    mapping: {},
    index: 0,
    row: {
      id: "source-1",
      uid: "application-1",
      state: "active",
      promoter_email: "partner@example.test",
      campaign: "Primary",
      created_at: "2025-01-01T00:00:00Z",
    },
  });
  const [customer] = await db
    .insert(importedCustomers)
    .values({
      workspaceId: context.workspaceId,
      programId: context.program.id,
      source: "firstpromoter",
      sourceAccount: "primary",
      externalId: profile.id,
      profile,
      fingerprint: "prepared",
      livemode: false,
      cutoverAt: new Date("2026-01-01T00:00:00Z"),
      affiliateId: context.affiliate.id,
      stripeCustomerId: "cus_1",
      stripeAccountId: ACCOUNT,
      billingEvidence: "Verified application UID crosswalk",
      termsConfirmed: true,
    })
    .returning();
  if (!customer) throw new Error("Missing customer");
  return { ...context, customer };
}
