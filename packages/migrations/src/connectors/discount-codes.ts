import type { SourceRecord } from "./types.ts";

/**
 * A promoter's discount code, kept as a configuration record so every source
 * can report codes the way its API lists them: on the membership, or in a
 * list of their own. The codes step (codes.ts) assigns them once Stripe
 * confirms each. `programId` is the source program when the code says.
 */
export function discountCodeRecord(input: {
  promoterId: string;
  code: string;
  programId?: string | null;
}): SourceRecord {
  return {
    kind: "configuration",
    id: `discount:${input.promoterId}:${input.code}`,
    programId: input.programId ?? "",
    original: { promoter_id: input.promoterId, code: input.code },
    issues: [],
  };
}
