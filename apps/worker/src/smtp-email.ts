import { EmailDeliveryError, type EmailTransport } from "@dop/email";
import { createTransport } from "nodemailer";

type SmtpConfig = {
  /** smtp://user:pass@host:587, or smtps:// for TLS from the start. */
  url: string;
  from: { email: string; name: string };
};

/**
 * Sends through any SMTP server. Only the worker's Node entry (index.ts)
 * builds it: Workers can't open SMTP connections, so the Cloudflare bundle
 * never includes it. Errors carry no server reply, which may echo addresses.
 */
export function createSmtpTransport(config: SmtpConfig): EmailTransport {
  const mailer = createTransport(config.url);
  return {
    async send(email) {
      try {
        await mailer.sendMail({
          from: { address: config.from.email, name: config.from.name },
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
        });
      } catch {
        throw new EmailDeliveryError();
      }
    },
  };
}
