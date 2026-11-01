import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
  type SourceProgram,
} from "@dop/db";
import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import { flagPromoters } from "./flag-promoters.ts";

const OUTSIDE =
  "This partner is in a different Dub reward group than most of the program, so the program's rate wouldn't match theirs. Confirm an equivalent program before activation.";

const partner = z.object({ partner_id: z.string(), group: z.string() });

/**
 * Dub pays partners by reward group, and its API doesn't say what a group
 * pays. One destination program can match one group: the largest one. The
 * program says how many groups it has, and partners in the others are held
 * for review rather than paid at the wrong rate.
 */
export async function flagDubRewardGroups(
  tx: Executor,
  item: MigrationConnector,
  program: SourceProgram,
): Promise<SourceProgram> {
  if (item.source !== "dub") return program;
  const rows = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        eq(migrationConnectorRecords.programKey, program.id),
        like(migrationConnectorRecords.externalId, "rewards:%"),
      ),
    );
  const partners = rows.flatMap(({ data }) => {
    if (data.kind !== "configuration") return [];
    const parsed = partner.safeParse(data.original);
    return parsed.success ? [parsed.data] : [];
  });
  const sizes = new Map<string, number>();
  for (const p of partners) sizes.set(p.group, (sizes.get(p.group) ?? 0) + 1);
  if (sizes.size < 2) return program;
  const largest = [...sizes].sort(
    ([a, left], [b, right]) => right - left || a.localeCompare(b),
  )[0]?.[0];
  await flagPromoters(tx, item, {
    programKey: program.id,
    promoterIds: partners
      .filter((p) => p.group !== largest)
      .map((p) => p.partner_id),
    issue: OUTSIDE,
  });
  const note = `Partners here are in ${sizes.size} Dub reward groups. Match this program to the largest group's terms; partners in the others are held for review.`;
  return program.issues.includes(note)
    ? program
    : { ...program, issues: [...program.issues, note] };
}
