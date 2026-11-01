import { z } from "zod";
import { payoutMethodRecord } from "./payout-methods.ts";
import { safeSourceRows } from "./provider-shared.ts";
import { unlessMissing } from "./transport.ts";
import type { SourcePageInput } from "./types.ts";

const method = z.object({
  method: z.string(),
  is_selected: z.boolean().nullish(),
  is_disabled: z.boolean().nullish(),
  details: z
    .object({
      paypal_email: z.string().nullish(),
      wise_email: z.string().nullish(),
    })
    .nullish(),
});

/**
 * How a promoter wants to be paid: their selected method if it's PayPal or
 * Wise, else another PayPal or Wise method they added. Bank details are
 * never copied; payouts here go by PayPal and Wise files.
 */
export async function firstpromoterPayoutMethodPage({
  task,
  request,
}: SourcePageInput) {
  const promoterId = task.parentId ?? "";
  // Nor any payout methods for one deleted since the scan listed them.
  const page = await unlessMissing(
    request("/payout_methods", { "filters[promoter_id]": promoterId }),
  );
  if (!page) return { records: [], next: null };
  const usable = safeSourceRows(page.body).flatMap((row) => {
    const m = method.safeParse(row);
    if (!m.success || m.data.is_disabled) return [];
    const emails = {
      paypal: m.data.details?.paypal_email,
      wise: m.data.details?.wise_email,
    };
    const kind = z.enum(["paypal", "wise"]).safeParse(m.data.method);
    const email = kind.success ? emails[kind.data] : null;
    return kind.success && email
      ? [{ method: kind.data, email, selected: m.data.is_selected === true }]
      : [];
  });
  const chosen = usable.find((m) => m.selected) ?? usable[0];
  return {
    records: chosen ? [payoutMethodRecord({ promoterId, ...chosen })] : [],
    next: null,
  };
}
