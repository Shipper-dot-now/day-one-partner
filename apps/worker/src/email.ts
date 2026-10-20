import {
  createEnchargeTransport,
  type Email,
  EmailDeliveryError,
  type EmailTransport,
  renderEmail,
} from "@dop/email";
import type { Logger } from "@dop/logger";
import { jobs, type PgBoss } from "@dop/queue";
import type { Env } from "./env.ts";
import { createPreviewTransport } from "./preview-email.ts";

type EmailJobDeps = { logger: Logger; emailTransport: EmailTransport };
type EmailMetadata = {
  jobId: string;
  template: Email["template"]["kind"];
  attempt: number;
};

async function deliver(
  deps: EmailJobDeps,
  input: { email: Email; metadata: EmailMetadata },
): Promise<void> {
  try {
    await deps.emailTransport.send(renderEmail(input.email));
  } catch (error) {
    deps.logger.warn(
      {
        ...input.metadata,
        outcome: "failed",
        status: error instanceof EmailDeliveryError ? error.status : undefined,
      },
      "email job",
    );
    if (error instanceof EmailDeliveryError) throw error;
    throw new Error("Email delivery failed");
  }
}

export function createEmailTransport(env: Env, logger: Logger): EmailTransport {
  if (env.EMAIL_TRANSPORT === "preview") {
    return createPreviewTransport(logger);
  }
  if (!env.ENCHARGE_API_KEY || !env.EMAIL_FROM_ADDRESS) {
    throw new Error("Encharge delivery requires API key and sender address");
  }
  return createEnchargeTransport({
    apiKey: env.ENCHARGE_API_KEY,
    from: { email: env.EMAIL_FROM_ADDRESS, name: env.EMAIL_FROM_NAME },
  });
}

export async function registerEmailJob(
  boss: PgBoss,
  deps: EmailJobDeps,
): Promise<void> {
  await boss.work(jobs.email.name, { localConcurrency: 5 }, async (batch) => {
    for (const job of batch) {
      const parsed = jobs.email.payload.safeParse(job.data);
      if (!parsed.success) throw new Error("Invalid email job payload");
      const email = parsed.data;
      const metadata = {
        jobId: job.id,
        template: email.template.kind,
        attempt: job.retryCount + 1,
      };
      // Leave time for the provider request; do not deliver an expiring link.
      if (Date.parse(email.expiresAt) <= Date.now() + 30_000) {
        deps.logger.info({ ...metadata, outcome: "expired" }, "email job");
        continue;
      }
      await deliver(deps, { email, metadata });
      deps.logger.info({ ...metadata, outcome: "processed" }, "email job");
    }
  });
}
