import type { Executor } from "@dop/db";
import type { Email } from "@dop/email";
import { jobs } from "./definitions.ts";
import type { JobQueue } from "./index.ts";

export class EmailEnqueueError extends Error {
  constructor(
    message:
      | "Invalid email job payload"
      | "Cannot enqueue expired email"
      | "Email enqueue failed",
  ) {
    super(message);
    this.name = "EmailEnqueueError";
  }
}

/**
 * Queues an email, dropped unsent if it can't go out before its links
 * expire. Pass transactionDb(tx) when the caller also writes data.
 */
export async function enqueueEmail(
  queue: JobQueue,
  input: Email,
  options: { db?: Executor } = {},
): Promise<void> {
  const parsed = jobs.email.payload.safeParse(input);
  if (!parsed.success) throw new EmailEnqueueError("Invalid email job payload");
  const keepUntil = new Date(parsed.data.expiresAt);
  if (keepUntil.getTime() - Date.now() < 1000)
    throw new EmailEnqueueError("Cannot enqueue expired email");
  try {
    const id = await queue.send(jobs.email.name, parsed.data, {
      ...options,
      keepUntil,
    });
    if (!id) throw new Error("Missing job id");
  } catch {
    throw new EmailEnqueueError("Email enqueue failed");
  }
}
