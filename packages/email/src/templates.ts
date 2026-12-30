import { billingCopy } from "./billing-templates.ts";
import type { Email, EmailCopy } from "./message.ts";

export type { EmailCopy } from "./message.ts";

/** Subjects are one line, whatever a user typed into a name. */
const oneLine = (value: string) => value.replace(/[\r\n]/g, " ");

const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : `${count} ${many}`;

type Template<Kind> = Extract<Email["template"], { kind: Kind }>;

/** The code that confirms a change to where an affiliate is paid. */
function payoutDetailsCodeCopy(
  template: Template<"payout-details-code">,
): EmailCopy {
  return {
    subject: "Confirm your new payout details",
    title: "Confirm where you're paid",
    introduction: `Hi ${template.name}, you asked for your affiliate commissions to be paid to ${template.destination}. Enter this code in your Day One Partner portal to confirm the change.`,
    action: "Open your portal",
    note: "If you didn't ask for this, don't share the code with anyone: your payout details stay as they are. Change your password if you think someone else has signed in to your account.",
  };
}

/** The code that confirms a new account's email. */
function verificationCodeCopy(
  template: Template<"verification-code">,
): EmailCopy {
  return {
    subject: "Your Day One Partner verification code",
    title: "Confirm your email address",
    introduction: `Hi ${template.name}, enter this code on the Day One Partner page you signed up on, or use the button below.`,
    action: "Confirm email",
    note: "If you didn't sign up for Day One Partner, you can ignore this email. Never share this code with anyone.",
  };
}

/** The code that signs an affiliate in to one company's own portal. */
function siteSignInCodeCopy(
  template: Template<"site-sign-in-code">,
): EmailCopy {
  return {
    subject: `Your sign-in code for ${oneLine(template.companyName)}`,
    title: `Sign in to ${template.companyName}'s affiliate program`,
    introduction: `Enter this code on ${template.companyName}'s affiliate page to see your links and earnings.`,
    action: "Open the affiliate page",
    note: "If you didn't ask for this, you can ignore this email. Never share this code with anyone.",
  };
}

/** A company moved its affiliate program here: where its affiliates go now. */
function programMovedCopy(template: Template<"program-moved">): EmailCopy {
  return {
    subject: `${oneLine(template.companyName)}'s affiliate program has moved`,
    title: "Your affiliate dashboard has moved",
    introduction: `Hi ${template.name}, ${template.companyName} now runs its affiliate program on Day One Partner. Your referral links keep working as they are, and you keep earning on the customers you've already referred.`,
    action: "Open your dashboard",
    note: "Sign in with this email address to see your links and earnings, and to say where you're paid.",
  };
}

/** A company's own words to its affiliates, each blank line a new paragraph. */
function announcementCopy(template: Template<"announcement">): EmailCopy {
  return {
    subject: oneLine(template.subject),
    eyebrow: oneLine(template.companyName).toUpperCase(),
    title: template.subject,
    introduction: `Hi ${template.name},`,
    paragraphs: template.body
      .replace(/\r\n?/g, "\n")
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean),
    action: "Open your dashboard",
    note: `You get this because you're an affiliate of ${template.companyName}.`,
    stop: {
      url: template.stopUrl,
      label: `Stop emails like this from ${template.companyName}`,
    },
  };
}

export function emailCopy(template: Email["template"]): EmailCopy {
  switch (template.kind) {
    case "migration-finished":
      return {
        subject: template.needsReview
          ? "Your import needs a review"
          : "Your import is complete",
        title: template.needsReview
          ? "Some imported records need attention"
          : "Your records have been imported",
        introduction: `We finished processing your ${template.source} import. ${template.needsReview ? "Open the migration page to resolve the remaining records." : "Open the migration page to check the results and finish installing tracking."}`,
        action: "View import",
        note: "Keep the old platform paused while you complete the switch. Stripe continues billing your customers as usual.",
      };
    case "affiliate-approved":
      return {
        subject: `You're approved for ${oneLine(template.programName)}`,
        title: "Your application is approved",
        introduction: `Hi ${template.name}, you can now share your referral link for ${template.programName}.`,
        action: "View your referral link",
        note: "Sign in to your affiliate portal to find your link and program details.",
      };
    case "program-moved":
      return programMovedCopy(template);
    case "announcement":
      return announcementCopy(template);
    case "verification":
      return {
        subject: "Verify your email for Day One Partner",
        title: "Confirm your email address",
        introduction: `Hi ${template.name}, confirm this email address for your Day One Partner account.`,
        action: "Verify email",
        note: "If you didn't request this email, you can ignore it.",
      };
    case "verification-code":
      return verificationCodeCopy(template);
    case "payout-details-code":
      return payoutDetailsCodeCopy(template);
    case "site-sign-in-code":
      return siteSignInCodeCopy(template);
    case "password-reset":
      return {
        subject: "Reset your Day One Partner password",
        title: "Choose a new password",
        introduction: `Hi ${template.name}, we received a request to reset your Day One Partner password.`,
        action: "Reset password",
        note: "If you didn't request this, you can ignore this email. Your password will stay the same.",
      };
    case "invitation":
      return {
        subject: `Join ${oneLine(template.workspaceName)} on Day One Partner`,
        title: `Join ${template.workspaceName}`,
        introduction: `${template.inviterName} invited you to join ${template.workspaceName} on Day One Partner.`,
        action: "Accept invitation",
        note: "Sign in or create an account with this email address to accept the invitation.",
      };
    case "application-received":
      return {
        subject: `New application for ${oneLine(template.programName)}`,
        title: `${template.applicantName} applied to ${template.programName}`,
        introduction: `${template.applicantName} wants to promote ${template.programName}. Approve or reject the application from your affiliates list.`,
        action: "Review the application",
        note: "You get this email because you're an owner or admin of the workspace.",
      };
    case "commission-earned":
      return {
        subject: `You earned ${template.amount} from ${oneLine(template.programName)}`,
        title: `You earned ${template.amount}`,
        introduction: `Hi ${template.name}, ${plural(template.sales, "a customer you referred", "customers you referred")} just paid, earning you ${template.amount} from ${template.programName}. It becomes payable once the program's hold period ends.`,
        action: "View your earnings",
        note: "A commission goes down if the customer is refunded during the hold period.",
      };
    case "payout-sent":
      return {
        subject: `${oneLine(template.companyName)} sent you ${template.amount}`,
        title: `You've been paid ${template.amount}`,
        introduction: `Hi ${template.name}, ${template.companyName} has sent ${template.amount} to your ${template.method === "bank" ? "bank" : template.method} account. It can take a few days to arrive.`,
        action: "View your payments",
        note: `If it hasn't arrived within a week, contact ${template.companyName}.`,
      };
    case "billing":
      return billingCopy(template);
    case "payouts-due":
      return {
        subject: `${plural(template.promoters, "An affiliate is", "affiliates are")} waiting to be paid`,
        title: `${template.amount} is ready to pay`,
        introduction: `${plural(template.promoters, "One affiliate", "affiliates")} in ${template.workspaceName} ${template.promoters === 1 ? "is" : "are"} owed ${template.amount} and ready to be paid.`,
        action: "Open payouts",
        note: "We remind you at most once a week while payouts are waiting.",
      };
  }
}
