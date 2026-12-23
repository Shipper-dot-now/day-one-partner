import type { Email, EmailCopy } from "./message.ts";

type Billing = Extract<Email["template"], { kind: "billing" }>;

/** Subjects are one line, whatever a user typed into a name. */
const oneLine = (value: string) => value.replace(/[\r\n]/g, " ");

/** What's wrong, in a sentence, and what fixes it. */
function problemOf(template: Billing): { what: string; action: string } {
  if (template.problem === "fee_unpaid") {
    return {
      what: `We couldn't charge ${template.amount} for ${template.month} to your card`,
      action: "Pay now",
    };
  }
  if (template.problem === "payment_failed") {
    return {
      what: "Stripe couldn't take your Day One Partner payment",
      action: "Update your card",
    };
  }
  if (template.amount && template.month) {
    return {
      what: `${template.amount} is due for ${template.month}, and there's no card on file to charge`,
      action: "Add a card",
    };
  }
  return {
    what: "There's no card on file for your Day One Partner fee",
    action: "Add a card",
  };
}

const NOTE = "You get this email because you own this workspace.";

/** The words of each billing email; see BILLING_NOTICES for when each goes. */
export function billingCopy(template: Billing): EmailCopy {
  const workspace = template.workspaceName;
  const name = oneLine(workspace);
  const problem = problemOf(template);
  switch (template.notice) {
    case "upcoming": {
      const why = template.closedMonth
        ? `Your MRR closed ${template.closedMonth} above the free limit, so ${workspace} is on the paid plan from ${template.month}.`
        : `${workspace} went over the free limit in ${template.month}.`;
      const card =
        template.problem === "card_needed"
          ? `We'll charge ${template.amount} on ${template.chargedOn}. There's no card on file yet, so please add one by then.`
          : `We'll charge ${template.amount} to your card on file on ${template.chargedOn}.`;
      const back = template.closedMonth
        ? "If your MRR drops back under, you're back to $0."
        : "Months under the limit stay free.";
      return {
        subject: `We'll charge ${template.amount} on ${template.chargedOn}`,
        title: "You've passed the free limit",
        introduction: `${why} ${card} ${back}`,
        action:
          template.problem === "card_needed" ? "Add a card" : "View billing",
        note: NOTE,
      };
    }
    case "charged":
      return {
        subject: `We charged ${template.amount} for ${template.month}`,
        title: "Your payment went through",
        introduction: `We charged ${template.amount} to your card on file for ${workspace}, for ${template.month}. Drop back under the free limit and you're back to $0.`,
        action: "View billing",
        note: NOTE,
      };
    case "failed":
      return {
        subject: `Action needed: payment problem for ${name}`,
        title: "Your payment didn't go through",
        introduction: `${problem.what}. Everything keeps working for now. Sort it out by ${template.locksOn} to keep ${workspace} open.`,
        action: problem.action,
        note: NOTE,
      };
    case "locks_soon":
      return {
        subject: `${name} locks in 2 days`,
        title: "Your workspace locks in 2 days",
        introduction: `${problem.what}. Unless it's sorted by ${template.locksOn}, the ${workspace} dashboard locks. Your affiliate links keep tracking either way.`,
        action: problem.action,
        note: NOTE,
      };
    case "locked":
      return {
        subject: `${name} is locked`,
        title: "Your workspace is locked",
        introduction: `${problem.what}, so the ${workspace} dashboard is locked. Your affiliate links still track sales until ${template.pausesOn}. After that, new sales are held until you pay.`,
        action: problem.action,
        note: NOTE,
      };
    case "pauses_soon":
      return {
        subject: `Affiliate tracking for ${name} pauses in 2 days`,
        title: "Affiliate tracking pauses in 2 days",
        introduction: `${problem.what}. From ${template.pausesOn}, new affiliate sales for ${workspace} are held instead of credited. They're kept, and credited once you pay.`,
        action: problem.action,
        note: NOTE,
      };
    case "paused":
      return {
        subject: `Affiliate tracking for ${name} is paused`,
        title: "Affiliate tracking is paused",
        introduction: `${problem.what}, so new affiliate sales for ${workspace} are being held. Your affiliates won't see new earnings until you pay. Pay, and every held sale is credited in order. Nothing is lost.`,
        action: problem.action,
        note: NOTE,
      };
    case "resolved":
      return {
        subject: `${name} is back to normal`,
        title: "Thanks, you're all set",
        introduction: `Your payment went through. ${workspace} is open again, and any affiliate sales held while it was paused are being credited now.`,
        action: "Open your workspace",
        note: NOTE,
      };
  }
}
