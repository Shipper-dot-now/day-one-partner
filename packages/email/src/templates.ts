import type { Email } from "./message.ts";

export type EmailCopy = {
  subject: string;
  title: string;
  introduction: string;
  action: string;
  note: string;
};

export function emailCopy(template: Email["template"]): EmailCopy {
  switch (template.kind) {
    case "affiliate-approved":
      return {
        subject: `You're approved for ${template.programName.replace(/[\r\n]/g, " ")}`,
        title: "Your application is approved",
        introduction: `Hi ${template.name}, you can now share your referral link for ${template.programName}.`,
        action: "View your referral link",
        note: "Sign in to your affiliate portal to find your link and program details.",
      };
    case "verification":
      return {
        subject: "Verify your email for Day One Partner",
        title: "Confirm your email address",
        introduction: `Hi ${template.name}, confirm this email address for your Day One Partner account.`,
        action: "Verify email",
        note: "If you didn't request this email, you can ignore it.",
      };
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
        subject: `Join ${template.workspaceName.replace(/[\r\n]/g, " ")} on Day One Partner`,
        title: `Join ${template.workspaceName}`,
        introduction: `${template.inviterName} invited you to join ${template.workspaceName} on Day One Partner.`,
        action: "Accept invitation",
        note: "Sign in or create an account with this email address to accept the invitation.",
      };
  }
}
