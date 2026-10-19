import { emailSchema } from "@dop/email";
import { jobs, type PgBoss } from "@dop/queue";
import type { JobWithMetadata } from "pg-boss";
import { z } from "zod";
import type { EmailCommand } from "./commands.ts";

type Queue = Pick<PgBoss, "findJobs" | "retry">;
type EmailJob = JobWithMetadata<unknown>;

/** Whitelist fields: queue payloads and failure output contain private data. */
function metadata(job: EmailJob) {
  const parsed = emailSchema.safeParse(job.data);
  return {
    jobId: job.id,
    template: parsed.success ? parsed.data.template.kind : "invalid",
    state: job.state,
    attempts: job.retryCount + 1,
    deadline: parsed.success ? parsed.data.expiresAt : null,
  };
}

export async function runEmailCommand(
  boss: Queue,
  command: EmailCommand,
  now: Date = new Date(),
) {
  if (command.kind === "list") {
    const found = await boss.findJobs<unknown>(jobs.email.name);
    return found
      .filter((candidate) => candidate.state === "failed")
      .map(metadata);
  }
  const [job] = await boss.findJobs<unknown>(jobs.email.name, {
    id: command.jobId,
  });
  if (!job) throw new Error("Email job not found");
  if (job.state !== "failed")
    throw new Error("Only failed email jobs can be retried");
  const parsed = emailSchema.safeParse(job.data);
  if (!parsed.success) throw new Error("Email job payload is invalid");
  if (
    Date.parse(parsed.data.expiresAt) <= now.getTime() + 30_000 ||
    job.keepUntil.getTime() <= now.getTime() + 30_000
  ) {
    throw new Error("Email job delivery deadline has passed or is too close");
  }
  // pg-boss atomically retries failed jobs only. Payload and retention stay intact.
  // pg-boss 12.37.1 returns this field at runtime; its declaration is empty.
  const result = z
    .object({ affected: z.number().int() })
    .safeParse(await boss.retry(jobs.email.name, job.id));
  if (!result.success || result.data.affected !== 1) {
    throw new Error(
      "Email retry was not applied; inspect the current job state",
    );
  }
  return [metadata(job)];
}
