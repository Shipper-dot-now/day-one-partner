import { slugify } from "@dop/core";
import { type Executor, organization, programs } from "@dop/db";
import { eq } from "drizzle-orm";

type ProgramValues = Omit<typeof programs.$inferInsert, "slug">;

/**
 * Inserts an imported program under a readable sign-up slug made from the
 * workspace and program names ("tidewren-silver"). Slugs are unique across
 * workspaces, so a taken one gets a number, then a random suffix.
 */
export async function insertImportedProgram(
  tx: Executor,
  values: ProgramValues,
) {
  const [workspace] = await tx
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, values.workspaceId));
  for (const slug of importedProgramSlugs(
    `${workspace?.name ?? ""} ${values.name}`,
  )) {
    // Skipping a conflict keeps the transaction usable for the next try.
    const [program] = await tx
      .insert(programs)
      .values({ ...values, slug })
      .onConflictDoNothing({ target: programs.slug })
      .returning({ id: programs.id });
    if (program) return program;
  }
  throw new Error("No free slug for the imported program");
}

export function* importedProgramSlugs(name: string) {
  const slug = slugify(name, 40);
  const base = slug.length >= 3 ? slug : "program";
  yield base;
  for (let n = 2; n <= 9; n++) yield `${base}-${n}`;
  for (let n = 0; n < 5; n++)
    yield `${base}-${crypto.randomUUID().slice(0, 6)}`;
}
