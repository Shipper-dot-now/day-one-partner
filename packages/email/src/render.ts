import {
  type Email,
  EXPIRING_KINDS,
  emailSchema,
  type RenderedEmail,
} from "./message.ts";
import { type EmailCopy, emailCopy } from "./templates.ts";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

/** A code to type in, set large so it's easy to read and copy. */
function codeBlock(code: string): string {
  return `<p style="margin:0 0 24px;font-size:34px;font-weight:600;letter-spacing:8px;font-family:Menlo,Consolas,monospace;">${escapeHtml(code)}</p>`;
}

/** When the link (and its code, if any) stops working. */
const expiryLine = (code: string | null, expiry: string) =>
  `This ${code ? "code and link expire" : "link expires"} at ${expiry}.`;

/** Tables and inline styles work in mail clients that strip external CSS. */
function layout(input: {
  copy: EmailCopy;
  url: string;
  /** A code to type in, shown above the button; null for most emails. */
  code: string | null;
  expiry: string | null;
}): string {
  const { copy, url, code, expiry } = input;
  const href = escapeHtml(url);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(copy.subject)}</title></head>
<body style="margin:0;background:#faf9f5;color:#1a2923;font-family:'Hanken Grotesk',Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(copy.title)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="width:100%;max-width:560px;">
<tr><td style="padding:0 0 24px;font-size:18px;font-weight:600;letter-spacing:-0.5px;">
<span style="display:inline-block;background:#1b674d;border-radius:8px;width:32px;height:32px;text-align:center;line-height:32px;color:#edba58;margin-right:8px;" aria-hidden="true">&#9728;</span>Day One Partner</td></tr>
<tr><td style="background:#fffefa;border:1px solid #e2e1d8;border-radius:8px;padding:36px 32px;">
<p style="margin:0 0 12px;color:#626b63;font-size:12px;letter-spacing:1px;">YOUR ACCOUNT</p>
<h1 style="margin:0 0 20px;font-size:28px;line-height:1.2;letter-spacing:-0.8px;font-weight:600;">${escapeHtml(copy.title)}</h1>
<p style="margin:0 0 28px;font-size:16px;line-height:1.6;">${escapeHtml(copy.introduction)}</p>
${code ? codeBlock(code) : ""}<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#1b674d" style="border-radius:6px;"><a href="${href}" style="display:inline-block;padding:14px 22px;color:#fafbf4;text-decoration:none;font-size:15px;font-weight:600;">${escapeHtml(copy.action)}</a></td></tr></table>
${expiry ? `<p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#626b63;">${expiryLine(code, escapeHtml(expiry))}</p>` : ""}
<p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#626b63;">${escapeHtml(copy.note)}</p>
<hr style="border:0;border-top:1px solid #e2e1d8;margin:28px 0 20px;">
<p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:#626b63;">If the button doesn't work, copy and paste this link into your browser:</p>
<a href="${href}" style="font-size:12px;line-height:1.6;color:#1b674d;word-break:break-all;">${href}</a>
</td></tr>
<tr><td style="padding:20px 0;font-size:12px;color:#626b63;">Day One Partner &middot; Affiliate partnerships, from day one.</td></tr>
</table></td></tr></table></body></html>`;
}

/** Validate even trusted callers: queued messages may outlive a deployment. */
export function renderEmail(input: Email): RenderedEmail {
  const email = emailSchema.parse(input);
  const copy = emailCopy(email.template);
  const expiry = !EXPIRING_KINDS.has(email.template.kind)
    ? null
    : `${new Date(email.expiresAt).toLocaleString("en-GB", {
        timeZone: "UTC",
        dateStyle: "medium",
        timeStyle: "short",
      })} UTC`;
  const url = email.template.actionUrl;
  const code = "code" in email.template ? email.template.code : null;
  const typed = code ? `Your code: ${code}\n\n` : "";
  const expires = expiry ? `\n\n${expiryLine(code, expiry)}` : "";
  return {
    to: email.to,
    subject: copy.subject,
    html: layout({ copy, url, code, expiry }),
    text: `${copy.title}\n\n${copy.introduction}\n\n${typed}${copy.action}: ${url}${expires}\n\n${copy.note}\n\nDay One Partner`,
  };
}
