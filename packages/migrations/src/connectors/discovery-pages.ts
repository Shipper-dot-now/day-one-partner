import type { MigrationSource } from "@dop/db";
import { fingerprint, MigrationConflict } from "../records.ts";
import { sourceAdapter } from "./registry.ts";
import type { SourcePage, SourceRequest, SourceTask } from "./types.ts";

export function discoveryTasks(input: {
  source: MigrationSource;
  tasks: SourceTask[];
}) {
  if (input.source !== "firstpromoter" || input.tasks[0]?.resource !== "links")
    return input.tasks.slice(0, 1);
  const tasks: SourceTask[] = [];
  // Five promoters' links at once: with a second between steps, that stays
  // well under FirstPromoter's 400 requests a minute. Ten reached it.
  for (const task of input.tasks.slice(0, 5)) {
    if (task.resource !== "links") break;
    tasks.push(task);
  }
  return tasks;
}

export async function readDiscoveryPages(input: {
  source: MigrationSource;
  tasks: SourceTask[];
  request: SourceRequest;
}) {
  const tasks = discoveryTasks(input);
  const adapter = sourceAdapter(input.source);
  const pages = await Promise.all(
    tasks.map(async (task) => {
      const page = await adapter.readPage({ task, request: input.request });
      validatePage(task, page);
      return page;
    }),
  );
  const followups = pages.flatMap((page) => page.tasks ?? []);
  const continuations = pages.flatMap((page) => (page.next ? [page.next] : []));
  const deferFollowups = input.source === "firstpromoter";
  return {
    consumed: tasks.length,
    records: pages.flatMap((page) => page.records),
    before: deferFollowups ? continuations : [...followups, ...continuations],
    after: deferFollowups ? followups : [],
    accountId: pages.find((page) => page.accountId)?.accountId,
  };
}

function validatePage(task: SourceTask, page: SourcePage) {
  if (page.next && JSON.stringify(page.next) === JSON.stringify(task))
    throw new MigrationConflict(
      "The source API repeated its pagination cursor. Check the source account or use exports.",
    );
  if (!page.next || !page.records.length) return;
  const hash = fingerprint(page.records);
  if (task.context?.previousPageHash === hash)
    throw new MigrationConflict(
      "The source repeated a page instead of advancing. Check source API pagination before retrying.",
    );
  page.next.context = { ...page.next.context, previousPageHash: hash };
}
