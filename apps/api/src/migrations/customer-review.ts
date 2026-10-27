import type { CustomerReview } from "@dop/migrations/customer-contracts";
import {
  customerRecord,
  customerStatus,
} from "@dop/migrations/customer-status";
import { MigrationConflict } from "@dop/migrations/records";
import type { z } from "@hono/zod-openapi";
import type { AppDeps } from "../context.ts";
import { verifyCustomerBilling } from "./customer-billing.ts";
import { saveCustomerReview } from "./customer-review-store.ts";

type Review = z.infer<typeof CustomerReview>;
export async function reviewCustomer(
  deps: AppDeps,
  input: {
    workspaceId: string;
    customerId: string;
    userId: string;
    review: Review;
  },
) {
  const { row } = await customerRecord(
    deps.db,
    input.workspaceId,
    input.customerId,
  );
  const verified = await verifyCustomerBilling(
    deps,
    row,
    input.review.stripeCustomerId,
  );
  if (
    input.review.history.knowledge === "known" &&
    input.review.history.firstPaidAt &&
    new Date(input.review.history.firstPaidAt) > row.cutoverAt
  )
    throw new MigrationConflict(
      "Historical commissioned payments must be dated at or before cutover.",
    );
  await saveCustomerReview(deps, { ...input, row, verified });
  const updated = await customerRecord(deps.db, input.workspaceId, row.id);
  return customerStatus(
    updated.row,
    updated.duration,
    updated.affiliateStatus === "approved",
  );
}
