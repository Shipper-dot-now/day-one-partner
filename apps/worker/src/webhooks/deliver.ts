import { signWebhook, WEBHOOK_TEST_EVENT } from "@dop/core";
import {
  type Database,
  type WebhookDelivery,
  type WebhookEndpoint,
  webhookDeliveries,
  webhookEndpoints,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { jobs, type RunningJob } from "@dop/queue";
import type { TokenCipher } from "@dop/stripe";
import { and, eq, sql } from "drizzle-orm";
import { SLACK_GONE_ERROR, slackBody } from "./slack.ts";

export type WebhookDeps = {
  db: Database;
  logger: Logger;
  /** Decrypts endpoints' signing secrets; the API's key. */
  cipher: TokenCipher;
  /** Tests answer for the endpoint; the real fetch otherwise. */
  webhookFetch?: typeof fetch;
  /** The dashboard, for links in Slack messages. */
  webUrl: string;
};

/** How long an endpoint has to answer. */
export const WEBHOOK_TIMEOUT_MS = 10_000;

export type DeliveryOutcome =
  | "delivered"
  | "failed"
  | "retrying"
  | "gone"
  | "already_done";

/** A failed try the queue should retry (see the job's settings). */
export class WebhookRetry extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookRetry";
  }
}

export type Attempt =
  | { ok: true; status: number }
  | { ok: false; status: number | null; retry: boolean; error: string };

const RETRY_STATUSES = new Set([408, 429]);

/**
 * 410 Gone: the receiver says this address is finished for good, as
 * Zapier does when a Zap is turned off or deleted (REST hooks). The
 * endpoint is switched off so nothing more is sent there.
 */
const GONE = 410;
/** Slack's answer for a webhook that was removed. */
const SLACK_REMOVED = 404;
export const GONE_ERROR =
  "Answered 410 Gone: the receiver no longer wants events here, so the endpoint was turned off.";

function outcomeOf(status: number): Attempt {
  if (status >= 200 && status < 300) return { ok: true, status };
  const retry = status >= 500 || RETRY_STATUSES.has(status);
  if (status === GONE) {
    return { ok: false, status, retry: false, error: GONE_ERROR };
  }
  const error =
    status >= 300 && status < 400
      ? `Answered ${status}: redirects aren't followed. Use the final address.`
      : `Answered ${status}.`;
  return { ok: false, status, retry, error };
}

function failureOf(error: unknown): Attempt {
  const timedOut = error instanceof Error && error.name === "TimeoutError";
  const reason = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    status: null,
    retry: true,
    error: timedOut
      ? `No answer within ${WEBHOOK_TIMEOUT_MS / 1000} seconds.`
      : `Couldn't connect: ${reason}`.slice(0, 200),
  };
}

/** One signed POST; never follows a redirect, never reads the answer. */
export async function postWebhook(
  send: typeof fetch,
  target: {
    url: string;
    secret: string;
    delivery: Pick<WebhookDelivery, "id" | "payload">;
    /** What to send instead of the event itself (a Slack message). */
    body?: string;
  },
  signal: AbortSignal,
): Promise<Attempt> {
  const { delivery } = target;
  const body = target.body ?? JSON.stringify(delivery.payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await signWebhook(target.secret, {
    id: delivery.id,
    timestamp,
    body,
  });
  try {
    const response = await send(target.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "DayOnePartner-Webhooks/1",
        "webhook-id": delivery.id,
        "webhook-timestamp": String(timestamp),
        "webhook-signature": signature,
      },
      body,
      // "error" isn't accepted on Workers; a 3xx comes back as a failure.
      redirect: "manual",
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      ]),
    });
    await response.body?.cancel();
    return outcomeOf(response.status);
  } catch (error) {
    return failureOf(error);
  }
}

/** When the queue will try again, mirroring its back-off. */
function nextTry(retryCount: number): Date {
  const { retryDelay, retryDelayMax } = jobs.webhookDelivery.settings;
  const seconds = Math.min(
    retryDelay * 2 ** retryCount,
    retryDelayMax ?? Number.POSITIVE_INFINITY,
  );
  return new Date(Date.now() + seconds * 1000);
}

async function record(
  db: Database,
  delivery: WebhookDelivery,
  change: Partial<WebhookDelivery>,
) {
  await db
    .update(webhookDeliveries)
    .set({ ...change, attempts: sql`${webhookDeliveries.attempts} + 1` })
    .where(
      and(
        eq(webhookDeliveries.id, delivery.id),
        eq(webhookDeliveries.status, "pending"),
      ),
    );
}

/**
 * One try at a delivery: signed JSON, or a Slack message for a Slack
 * channel. An endpoint whose receiver says it's gone for good is turned
 * off.
 */
async function attemptDelivery(
  deps: WebhookDeps,
  {
    endpoint,
    delivery,
  }: { endpoint: WebhookEndpoint; delivery: WebhookDelivery },
  signal: AbortSignal,
): Promise<Attempt> {
  const slack = endpoint.kind === "slack";
  const attempt = await postWebhook(
    deps.webhookFetch ?? fetch,
    {
      url: endpoint.url,
      secret: deps.cipher.decrypt(endpoint.secretCiphertext),
      delivery,
      ...(slack
        ? { body: await slackBody(deps.db, delivery, deps.webUrl) }
        : {}),
    },
    signal,
  );
  if (attempt.ok) return attempt;
  const gone =
    attempt.status === GONE || (slack && attempt.status === SLACK_REMOVED);
  if (!gone) return attempt;
  await switchOff(deps.db, endpoint.id);
  return slack ? { ...attempt, error: SLACK_GONE_ERROR } : attempt;
}

/** Turns an endpoint off, which also fails its pending retries. */
async function switchOff(db: Database, endpointId: string) {
  await db
    .update(webhookEndpoints)
    .set({ enabled: false })
    .where(eq(webhookEndpoints.id, endpointId));
}

/**
 * Sends one delivery to its endpoint and records how it went: 2xx is
 * delivered; a timeout, network error, 408, 429 or 5xx is retried by the
 * queue until its tries run out; anything else fails at once, and a 410
 * also turns the endpoint off. A deleted
 * endpoint has nothing to send; a disabled one stops its events (but not
 * a test the company asked for).
 */
export async function deliverWebhook(
  deps: WebhookDeps,
  job: Pick<RunningJob<unknown>, "retryCount" | "retryLimit" | "signal"> & {
    deliveryId: string;
  },
): Promise<DeliveryOutcome> {
  const [row] = await deps.db
    .select({ delivery: webhookDeliveries, endpoint: webhookEndpoints })
    .from(webhookDeliveries)
    .innerJoin(
      webhookEndpoints,
      eq(webhookEndpoints.id, webhookDeliveries.endpointId),
    )
    .where(eq(webhookDeliveries.id, job.deliveryId));
  if (!row) return "gone";
  const { delivery, endpoint } = row;
  if (delivery.status !== "pending") return "already_done";
  if (!endpoint.enabled && delivery.eventType !== WEBHOOK_TEST_EVENT) {
    await record(deps.db, delivery, {
      status: "failed",
      lastError: "The endpoint was disabled.",
      nextAttemptAt: null,
    });
    return "failed";
  }
  const attempt = await attemptDelivery(
    deps,
    { endpoint, delivery },
    job.signal,
  );
  if (attempt.ok) {
    await record(deps.db, delivery, {
      status: "delivered",
      lastStatusCode: attempt.status,
      lastError: null,
      nextAttemptAt: null,
      deliveredAt: new Date(),
    });
    return "delivered";
  }
  const retrying = attempt.retry && job.retryCount < job.retryLimit;
  await record(deps.db, delivery, {
    status: retrying ? "pending" : "failed",
    lastStatusCode: attempt.status,
    lastError: attempt.error,
    nextAttemptAt: retrying ? nextTry(job.retryCount) : null,
  });
  if (retrying) throw new WebhookRetry(attempt.error);
  return "failed";
}
