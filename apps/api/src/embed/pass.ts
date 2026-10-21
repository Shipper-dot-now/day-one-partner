import type { Database } from "@dop/db";
import { z } from "zod";
import type { StateSigner } from "../lib/signed-state.ts";
import { embedSecretVersion } from "./secret.ts";

/** How long the embedded page may use its pass before it must reload. */
export const PASS_TTL_SECONDS = 2 * 60 * 60;

/** What an embed pass lets its holder see: one affiliate, nothing else. */
const Pass = z.object({
  purpose: z.literal("embed"),
  affiliateId: z.uuid(),
  userId: z.string().min(1),
  programId: z.uuid(),
  secretVersion: z.number(),
});

export type EmbedPass = z.infer<typeof Pass>;

/** A pass for one customer's membership, tied to the current secret. */
export function issuePass(
  signer: StateSigner,
  pass: Omit<EmbedPass, "purpose">,
): string {
  return signer.sign({ purpose: "embed", ...pass }, PASS_TTL_SECONDS);
}

/**
 * The pass in an `Authorization: Bearer` header, if it's genuine, unexpired
 * and issued under the program's current secret (replacing the secret ends
 * every pass issued before); otherwise null.
 */
export async function readPass(
  db: Database,
  { signer, header }: { signer: StateSigner; header: string | undefined },
): Promise<EmbedPass | null> {
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : null;
  const pass = token ? signer.verify(token, Pass) : null;
  if (!pass) return null;
  const version = await embedSecretVersion(db, pass.programId);
  return version === pass.secretVersion ? pass : null;
}
