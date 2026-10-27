import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { migrationConnectors } from "./schema/migration-connectors.ts";

/** Call under the workspace money lock before creating or settling payouts. */
export async function migrationPayoutHold(
  db: Executor,
  input: { workspaceId: string; livemode: boolean },
): Promise<boolean> {
  const [pending] = await db
    .select({ id: migrationConnectors.id })
    .from(migrationConnectors)
    .where(
      and(
        eq(migrationConnectors.workspaceId, input.workspaceId),
        eq(migrationConnectors.livemode, input.livemode),
        isNotNull(migrationConnectors.cutoverAt),
        isNull(migrationConnectors.sourceStoppedAt),
      ),
    )
    .limit(1);
  return Boolean(pending);
}
