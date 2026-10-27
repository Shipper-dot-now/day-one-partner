import { z } from "zod";
import { firstPromoterParameter } from "../firstpromoter-links.ts";
import { sourceId, sourceRecords } from "./provider-shared.ts";
import type { SourcePageInput, SourceRecord } from "./types.ts";
export async function firstpromoterLinkPage({
  task,
  request,
}: SourcePageInput) {
  const { body } = await request(
    `/promoters/${encodeURIComponent(task.parentId ?? "")}/referral_links`,
  );
  const rows = z.array(z.record(z.string(), z.json())).parse(body);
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
