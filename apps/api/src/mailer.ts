import type { Logger } from "@dop/logger";

export type Email = { to: string; subject: string; text: string };

export type Mailer = { send: (email: Email) => Promise<void> };

/**
 * Sends through Resend when configured. Without an API key (local dev, tests)
 * the email is logged instead, so links stay usable without an email account.
 */
export function createMailer(config: {
  resendApiKey: string | undefined;
  from: string;
  logger: Logger;
  fetchFn?: typeof fetch;
}): Mailer {
  const { resendApiKey, from, logger, fetchFn = fetch } = config;

  if (!resendApiKey) {
    return {
      send: (email) => {
        logger.info(
          { to: email.to, subject: email.subject, text: email.text },
          "email (not sent: RESEND_API_KEY unset)",
        );
        return Promise.resolve();
      },
    };
  }

  return {
    async send(email) {
      const response = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ from, ...email }),
      });
      if (!response.ok) {
        throw new Error(
          `Resend rejected the email (HTTP ${response.status}): ${await response.text()}`,
        );
      }
    },
  };
}
