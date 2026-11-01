import { z } from "zod";
import { firstPromoterParameter } from "../firstpromoter-links.ts";
import { sourceId, sourceRecords } from "./provider-shared.ts";
import { unlessMissing } from "./transport.ts";
import type { SourcePageInput, SourceRecord } from "./types.ts";
export async function firstpromoterLinkPage({
  task,
  request,
}: SourcePageInput) {
  // FirstPromoter has no links to show for an archived promoter.
  const page = await unlessMissing(
    request(
      `/promoters/${encodeURIComponent(task.parentId ?? "")}/referral_links`,
    ),
  );
  if (!page) return { records: [], next: null };
  const rows = z.array(z.record(z.string(), z.json())).parse(page.body);
  const records = rows.flatMap((row) =>
    sourceRecords("link", row, (raw): SourceRecord[] => {
      const r = z
        .object({
          id: sourceId.nullable().optional(),
          url: z.url(),
          campaign: z.object({ id: sourceId }),
        })
        .parse(raw);
      const parameter = firstPromoterParameter(r.url);
      return [
        {
          kind: "link",
          id: r.id ?? r.url,
          programId: r.campaign.id,
          promoterId: task.parentId ?? "",
          code: new URL(r.url).searchParams.get(parameter),
          url: r.url,
          parameter,
          issues: [],
        },
      ];
    }),
  );
  return { records, next: null };
}
