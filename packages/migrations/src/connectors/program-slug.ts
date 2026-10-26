import { slugify } from "@dop/core";
import { type Executor, organization, programs } from "@dop/db";
import { eq } from "drizzle-orm";

type ProgramValues = Omit<typeof programs.$inferInsert, "slug">;

/**
 * Inserts an imported program under a readable sign-up slug made from the
 * workspace and program names ("tidewren-silver"), or the program name
 * alone when it already names the company. Slugs are unique across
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
    programSlugName(workspace?.name ?? "", values.name),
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

/**
 * The text a program's slug is made from. "Tidewren Gold Affiliates" in the
 * "Tidewren" (or "Tidewren (demo)") workspace stays as it is, rather than
 * becoming "tidewren-tidewren-gold-affiliates".
 */
export function programSlugName(workspace: string, program: string) {
  const company = slugify(workspace, 40);
  const name = slugify(program, 40);
  if (!company) return program;
  const [companyWord = ""] = company.split("-");
  const named =
    name === company ||
    name.startsWith(`${company}-`) ||
    (companyWord.length >= 3 && name.split("-")[0] === companyWord);
  return named ? program : `${workspace} ${program}`;
}

export function* importedProgramSlugs(name: string) {
  const slug = slugify(name, 40);
  const base = slug.length >= 3 ? slug : "program";
  yield base;
  for (let n = 2; n <= 9; n++) yield `${base}-${n}`;
  for (let n = 0; n < 5; n++)
    yield `${base}-${crypto.randomUUID().slice(0, 6)}`;
}
