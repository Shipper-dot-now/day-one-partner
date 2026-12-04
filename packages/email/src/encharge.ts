import type { EmailTransport } from "./message.ts";

export type EnchargeConfig = {
  apiKey: string;
  from: { email: string; name: string };
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

export class EmailDeliveryError extends Error {
  readonly status: number | undefined;

  constructor(status?: number) {
    super(
      status
        ? `Encharge rejected email (HTTP ${status})`
        : "Encharge request failed or timed out",
    );
    this.name = "EmailDeliveryError";
    this.status = status;
  }
}

/** Errors contain only safe metadata, never request data or provider bodies. */
export function createEnchargeTransport(
  config: EnchargeConfig,
): EmailTransport {
  const { apiKey, from, fetchFn = fetch, timeoutMs = 10_000 } = config;
  return {
    async send(email) {
      let response: Response;
      try {
        response = await fetchFn("https://api.encharge.io/v1/emails/send", {
          method: "POST",
          headers: {
            "X-Encharge-Token": apiKey,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(timeoutMs),
          // A redirect is refused as a failed send, not followed. ("error"
          // isn't supported on Cloudflare Workers.)
          redirect: "manual",
          body: JSON.stringify({
            to: email.to,
            from: email.fromName ? { ...from, name: email.fromName } : from,
            subject: email.subject,
            html: email.html,
            UTMTags: false,
            unsubscribeCheck: false,
          }),
        });
        await response.body?.cancel();
      } catch {
        throw new EmailDeliveryError();
      }
      if (!response.ok) {
        throw new EmailDeliveryError(response.status);
      }
    },
  };
}
