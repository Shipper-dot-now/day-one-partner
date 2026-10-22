import type { MigrationSource } from "@dop/db";
import { dubAdapter } from "./provider-dub.ts";
import { firstpromoterAdapter } from "./provider-firstpromoter.ts";
import { rewardfulAdapter } from "./provider-rewardful.ts";
import { toltAdapter } from "./provider-tolt.ts";
import type { SourceAdapter } from "./types.ts";

const adapters: Record<MigrationSource, SourceAdapter> = {
  rewardful: rewardfulAdapter,
  firstpromoter: firstpromoterAdapter,
  tolt: toltAdapter,
  dub: dubAdapter,
};
export function sourceAdapter(source: MigrationSource) {
  return adapters[source];
}
