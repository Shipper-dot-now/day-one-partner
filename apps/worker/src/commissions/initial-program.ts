import type { Executor } from "@dop/db";
import {
  existingReferral,
  findCredit,
  type SaleInput,
} from "../attribution/attribute-sale.ts";
import { precedesCredit } from "../attribution/referral-order.ts";
import { earnsInitialRate } from "./affiliate-rule.ts";

/**
 * Whether a sale earns under an initial rate, for the affiliate it credits:
 * an earlier eligible sale can change which affiliate earns.
 */
export async function initialRateTarget(
  db: Executor,
  sale: SaleInput,
): Promise<{ existing: boolean } | null> {
  const existing = await existingReferral(db, sale);
  const candidate =
    !existing || (await precedesCredit(db, existing, sale))
      ? await findCredit(db, sale)
      : null;
  const credit = candidate ?? existing;
  if (!credit) return null;
  const initial = await earnsInitialRate(db, {
    workspaceId: sale.workspaceId,
    affiliateId: credit.affiliateId,
  });
  return initial ? { existing: Boolean(existing && !candidate) } : null;
}
