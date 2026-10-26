import type { Mailer } from "@dop/email";
import { enqueueEmail, type JobQueue } from "@dop/queue";
import { APIError } from "better-auth/api";

export class AuthEmailUnavailableError extends APIError {
  constructor() {
    super("SERVICE_UNAVAILABLE", {
      message: "Email delivery is temporarily unavailable. Please try again.",
    });
  }
}

/** Better Auth callbacks await persistence; provider I/O runs in the worker. */
export function createMailer(boss: JobQueue): Mailer {
  return {
    async send(email) {
      try {
        await enqueueEmail(boss, email);
      } catch {
        throw new AuthEmailUnavailableError();
      }
    },
  };
}
