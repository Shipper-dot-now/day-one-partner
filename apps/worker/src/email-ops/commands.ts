import { z } from "zod";

export type EmailCommand = { kind: "list" } | { kind: "retry"; jobId: string };
const usage = "Usage: email:jobs list | email:jobs retry <job-id>";

export function parseCommand(args: string[]): EmailCommand {
  if (args.length === 1 && args[0] === "list") return { kind: "list" };
  if (args.length === 2 && args[0] === "retry") {
    const id = z.uuid().safeParse(args[1]);
    if (id.success) return { kind: "retry", jobId: id.data };
  }
  throw new Error(usage);
}

/** Queue access needs only the same database URLs used by the worker. */
export function operatorDatabaseUrl(source: NodeJS.ProcessEnv): string {
  const parsed = z
    .object({
      DATABASE_URL: z.url(),
      DATABASE_URL_DIRECT: z.url().optional(),
    })
    .safeParse(source);
  if (!parsed.success)
    throw new Error("Set valid DATABASE_URL and optional DATABASE_URL_DIRECT");
  return parsed.data.DATABASE_URL_DIRECT ?? parsed.data.DATABASE_URL;
}
