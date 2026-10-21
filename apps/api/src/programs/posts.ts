import {
  type Database,
  type ProgramPost,
  programPosts,
  programs,
} from "@dop/db";
import { and, asc, eq, inArray } from "drizzle-orm";

export type PostContent = { title: string; body: string };

type PostRef = { workspaceId: string; programId: string };

/** A post as the API returns it, to companies and promoters alike. */
export const postToJson = ({ id, title, body }: ProgramPost) => ({
  id,
  title,
  body,
});

/** Whether the program exists and belongs to the workspace. */
export async function isWorkspaceProgram(
  db: Database,
  { workspaceId, programId }: PostRef,
): Promise<boolean> {
  const [program] = await db
    .select({ id: programs.id })
    .from(programs)
    .where(
      and(eq(programs.id, programId), eq(programs.workspaceId, workspaceId)),
    );
  return program !== undefined;
}

const inProgram = ({ workspaceId, programId }: PostRef) =>
  and(
    eq(programPosts.workspaceId, workspaceId),
    eq(programPosts.programId, programId),
  );

/** A program's posts, oldest first, so the company decides the order. */
export function listPosts(db: Database, ref: PostRef): Promise<ProgramPost[]> {
  return db
    .select()
    .from(programPosts)
    .where(inProgram(ref))
    .orderBy(asc(programPosts.createdAt));
}

/** Posts for several programs at once, by program. */
export async function postsByProgram(
  db: Database,
  programIds: string[],
): Promise<Map<string, ProgramPost[]>> {
  const byProgram = new Map<string, ProgramPost[]>();
  if (programIds.length === 0) return byProgram;
  const rows = await db
    .select()
    .from(programPosts)
    .where(inArray(programPosts.programId, programIds))
    .orderBy(asc(programPosts.createdAt));
  for (const row of rows) {
    const list = byProgram.get(row.programId);
    if (list) list.push(row);
    else byProgram.set(row.programId, [row]);
  }
  return byProgram;
}

/** Adds a post; null when the program isn't the workspace's. */
export async function createPost(
  db: Database,
  input: PostRef & { content: PostContent },
): Promise<ProgramPost | null> {
  if (!(await isWorkspaceProgram(db, input))) return null;
  const [post] = await db
    .insert(programPosts)
    .values({
      workspaceId: input.workspaceId,
      programId: input.programId,
      ...input.content,
    })
    .returning();
  return post ?? null;
}

/** Rewrites a post; null when there's no such post in the program. */
export async function updatePost(
  db: Database,
  input: PostRef & { postId: string; content: PostContent },
): Promise<ProgramPost | null> {
  const [post] = await db
    .update(programPosts)
    .set(input.content)
    .where(and(inProgram(input), eq(programPosts.id, input.postId)))
    .returning();
  return post ?? null;
}

/** Removes a post; false when there was none. */
export async function deletePost(
  db: Database,
  input: PostRef & { postId: string },
): Promise<boolean> {
  const deleted = await db
    .delete(programPosts)
    .where(and(inProgram(input), eq(programPosts.id, input.postId)))
    .returning({ id: programPosts.id });
  return deleted.length > 0;
}
