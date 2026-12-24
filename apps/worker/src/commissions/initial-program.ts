import type { Executor } from "@dop/db";
import {
  existingReferral,
  findCredit,
  type SaleInput,
} from "../attribution/attribute-sale.ts";
import { earnsInitialRate } from "./affiliate-rule.ts";

/**
 * Whether a sale earns under an initial rate, for the affiliate it credits:
 * a referral the customer already has wins, just as when it's attributed.
 */
export async function initialRateTarget(
  db: Executor,
  sale: SaleInput,
): Promise<{ existing: boolean } | null> {
  const existing = await existingReferral(db, sale);
  const credit = existing ?? (await findCredit(db, sale));
  if (!credit) return null;
  const initial = await earnsInitialRate(db, {
    workspaceId: sale.workspaceId,
    affiliateId: credit.affiliateId,
  });
  return initial ? { existing: Boolean(existing) } : null;
}
