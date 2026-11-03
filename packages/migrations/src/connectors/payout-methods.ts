import type { MigrationConnectorRecord, MigrationPromoterData } from "@dop/db";
import { z } from "zod";
import type { SourceRecord } from "./types.ts";

type Payout = NonNullable<MigrationPromoterData["payout"]>;

/**
 * Where a promoter is paid, for a source that lists it apart from the
 * promoter (FirstPromoter's payout methods). Used at commit when the
 * promoter record has none of its own.
 */
export function payoutMethodRecord(input: {
  promoterId: string;
  method: Payout["method"];
  email: string;
}): SourceRecord {
  return {
    kind: "configuration",
    id: `payout-method:${input.promoterId}`,
    programId: "account",
    original: { method: input.method, email: input.email },
    issues: [],
  };
}

const stored = z.object({
  method: z.enum(["paypal", "wise"]),
  email: z.string(),
});

/** The payout details a stored payout-method record holds, if it holds any. */
export function storedPayoutMethod(
  data: MigrationConnectorRecord["data"],
): Payout | undefined {
  if (data.kind !== "configuration") return undefined;
  const parsed = stored.safeParse(data.original);
  return parsed.success ? parsed.data : undefined;
}
