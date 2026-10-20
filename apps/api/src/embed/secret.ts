import { randomBytes } from "node:crypto";
import { type Database, programEmbedSecrets, programs } from "@dop/db";
import type { TokenCipher } from "@dop/stripe";
import { and, eq } from "drizzle-orm";

/** Recognisable in a company's config, like Stripe's sk_ keys. */
const PREFIX = "dop_embed_";

type ProgramRef = { workspaceId: string; programId: string };

async function isWorkspaceProgram(db: Database, ref: ProgramRef) {
  const [program] = await db
    .select({ id: programs.id })
    .from(programs)
    .where(
      and(
        eq(programs.id, ref.programId),
        eq(programs.workspaceId, ref.workspaceId),
      ),
    );
  return program !== undefined;
}

/**
 * Creates the program's embed secret, or replaces it (tokens signed with
 * the old one stop working at once). Returns it in plain text this once;
 * null when the program isn't the workspace's.
 */
export async function rotateEmbedSecret(
  db: Database,
  input: ProgramRef & { cipher: TokenCipher; now: Date },
): Promise<string | null> {
  if (!(await isWorkspaceProgram(db, input))) return null;
  const secret = `${PREFIX}${randomBytes(32).toString("base64url")}`;
  const secretCiphertext = input.cipher.encrypt(secret);
  await db
    .insert(programEmbedSecrets)
    .values({
      workspaceId: input.workspaceId,
      programId: input.programId,
      secretCiphertext,
      createdAt: input.now,
    })
    .onConflictDoUpdate({
      target: programEmbedSecrets.programId,
      set: { secretCiphertext, createdAt: input.now },
    });
  return secret;
}

/**
 * The program's sign-up slug (its embed page's address) and when its
 * secret was made, if it has one; null when it isn't the workspace's.
 */
export async function embedSettings(
  db: Database,
  ref: ProgramRef,
): Promise<{ slug: string; secretCreatedAt: Date | null } | null> {
  const [row] = await db
    .select({
      slug: programs.slug,
      secretCreatedAt: programEmbedSecrets.createdAt,
    })
    .from(programs)
    .leftJoin(
      programEmbedSecrets,
      eq(programEmbedSecrets.programId, programs.id),
    )
    .where(
      and(
        eq(programs.id, ref.programId),
        eq(programs.workspaceId, ref.workspaceId),
      ),
    );
  return row ?? null;
}

/**
 * Which secret is current, as a number that changes on every rotation;
 * passes carry it, so rotating ends them too. Null if there's none.
 */
export async function embedSecretVersion(
  db: Database,
  programId: string,
): Promise<number | null> {
  const [row] = await db
    .select({ createdAt: programEmbedSecrets.createdAt })
    .from(programEmbedSecrets)
    .where(eq(programEmbedSecrets.programId, programId));
  return row ? row.createdAt.getTime() : null;
}

/** The program's secret in plain text, for checking tokens; null if none. */
export async function embedSecretFor(
  db: Database,
  { programId, cipher }: { programId: string; cipher: TokenCipher },
): Promise<{ secret: string; version: number } | null> {
  const [row] = await db
    .select({
      ciphertext: programEmbedSecrets.secretCiphertext,
      createdAt: programEmbedSecrets.createdAt,
    })
    .from(programEmbedSecrets)
    .where(eq(programEmbedSecrets.programId, programId));
  return row
    ? {
        secret: cipher.decrypt(row.ciphertext),
        version: row.createdAt.getTime(),
      }
    : null;
}
