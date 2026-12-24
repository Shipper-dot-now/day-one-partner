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

type Sender = NonNullable<Email["sender"]>;

/** Ours, for emails about a person's own account. */
const OURS = { color: "#0a2a66", textColor: "#ffffff" };

/** The top of the email: the company's logo or name, else ours. */
function masthead(sender: Sender | undefined): string {
  if (sender?.logoUrl) {
    return `<img src="${escapeHtml(sender.logoUrl)}" alt="${escapeHtml(sender.name)}" height="40" style="display:block;max-height:40px;max-width:220px;border:0;">`;
  }
  return escapeHtml(sender?.name ?? "Day One Partner");
}

/** The line under the card: whose email it is. */
const footer = (sender: Sender | undefined) =>
  sender
    ? `Sent for ${sender.name} by Day One Partner.`
    : "Day One Partner · Affiliate partnerships, from day one.";

/** A sender's own paragraphs; a single line break stays a line break. */
const paragraphsHtml = (paragraphs: string[] | undefined) =>
  (paragraphs ?? [])
    .map(
      (paragraph) =>
        `<p style="margin:0 0 20px;font-size:16px;line-height:1.6;">${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`,
    )
    .join("");

/** The link to stop this kind of email, under the note. */
const stopHtml = (stop: EmailCopy["stop"]) =>
  stop
    ? `<p style="margin:12px 0 0;font-size:13px;line-height:1.6;"><a href="${escapeHtml(stop.url)}" style="color:#4b5563;">${escapeHtml(stop.label)}</a></p>`
    : "";

/** Tables and inline styles work in mail clients that strip external CSS. */
function layout(input: {
  copy: EmailCopy;
  url: string;
  /** A code to type in, shown above the button; null for most emails. */
  code: string | null;
  expiry: string | null;
  sender: Sender | undefined;
}): string {
  const { copy, url, code, expiry, sender } = input;
  const href = escapeHtml(url);
  const button = {
    color: sender?.color ?? OURS.color,
    textColor: (sender?.color && sender.textColor) || OURS.textColor,
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(copy.subject)}</title></head>
<body style="margin:0;background:#fbfbf9;color:#0b1d45;font-family:Geist,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(copy.title)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="width:100%;max-width:560px;">
<tr><td style="padding:0 0 24px;font-size:18px;font-weight:600;letter-spacing:-0.4px;">${masthead(sender)}</td></tr>
<tr><td style="background:#ffffff;border:1px solid #e4e3dd;border-radius:10px;padding:36px 32px;">
<p style="margin:0 0 12px;color:#4b5563;font-size:12px;letter-spacing:1.5px;font-family:Menlo,Consolas,monospace;">${escapeHtml(copy.eyebrow ?? "YOUR ACCOUNT")}</p>
<h1 style="margin:0 0 20px;font-family:Newsreader,Georgia,serif;font-size:32px;line-height:1.15;letter-spacing:-0.6px;font-weight:300;">${escapeHtml(copy.title)}</h1>
<p style="margin:0 0 ${copy.paragraphs?.length ? 20 : 28}px;font-size:16px;line-height:1.6;">${escapeHtml(copy.introduction)}</p>
${paragraphsHtml(copy.paragraphs)}${code ? codeBlock(code) : ""}<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="${button.color}" style="border-radius:999px;"><a href="${href}" style="display:inline-block;padding:14px 24px;color:${button.textColor};text-decoration:none;font-size:15px;font-weight:500;">${escapeHtml(copy.action)}</a></td></tr></table>
${expiry ? `<p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#4b5563;">${expiryLine(code, escapeHtml(expiry))}</p>` : ""}
<p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#4b5563;">${escapeHtml(copy.note)}</p>${stopHtml(copy.stop)}
<hr style="border:0;border-top:1px solid #e4e3dd;margin:28px 0 20px;">
<p style="margin:0 0 8px;font-size:12px;line-height:1.6;color:#4b5563;">If the button doesn't work, copy and paste this link into your browser:</p>
<a href="${href}" style="font-size:12px;line-height:1.6;color:#1f3fbf;word-break:break-all;">${href}</a>
</td></tr>
<tr><td style="padding:20px 0;font-size:12px;color:#4b5563;">${escapeHtml(footer(sender))}</td></tr>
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
  const { sender } = email;
  const body = copy.paragraphs?.length
    ? `\n\n${copy.paragraphs.join("\n\n")}`
    : "";
  const stop = copy.stop ? `\n\n${copy.stop.label}: ${copy.stop.url}` : "";
  return {
    to: email.to,
    subject: copy.subject,
    html: layout({ copy, url, code, expiry, sender }),
    text: `${copy.title}\n\n${copy.introduction}${body}\n\n${typed}${copy.action}: ${url}${expires}\n\n${copy.note}${stop}\n\n${footer(sender)}`,
    ...(sender ? { fromName: sender.name } : {}),
  };
}
