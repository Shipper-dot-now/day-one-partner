import type {
  Executor,
  MigrationConnector,
  MigrationPromoterData,
} from "@dop/db";
import { migrationConnectorRecords } from "@dop/db";
import { and, eq } from "drizzle-orm";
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

export async function sourcePayoutMethod(
  tx: Executor,
  item: MigrationConnector,
  promoterId: string,
): Promise<Payout | undefined> {
  const [row] = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        eq(migrationConnectorRecords.externalId, `payout-method:${promoterId}`),
      ),
    );
  if (row?.data.kind !== "configuration") return undefined;
  const parsed = stored.safeParse(row.data.original);
  return parsed.success ? parsed.data : undefined;
}
