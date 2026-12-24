import { formatMoney } from "./currency.ts";
import { WEBHOOK_TEST_EVENT, webhookUrlProblems } from "./webhook-events.ts";

/*
 * Slack channels as webhook endpoints: a company pastes a Slack incoming
 * webhook address and picks events, and each event is posted to the
 * channel as a short message instead of signed JSON (docs/slack.md).
 */

/** Where Slack's incoming webhooks live (commercial and GovSlack). */
const SLACK_HOSTS = ["hooks.slack.com", "hooks.slack-gov.com"];
const SLACK_PATH = /^\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/;

export const SLACK_URL_PROBLEM =
  "Paste a Slack incoming webhook address, like https://hooks.slack.com/services/T000/B000/XXXX. In Slack, turn on Incoming Webhooks for an app and add one for the channel to get it.";

/** Why an address can't be a Slack channel's endpoint; empty when fine. */
export function slackUrlProblems(input: string): string[] {
  const problems = webhookUrlProblems(input);
  if (problems.length) return problems;
  const url = new URL(input.trim());
  return SLACK_HOSTS.includes(url.hostname.toLowerCase()) &&
    SLACK_PATH.test(url.pathname) &&
    !url.search
    ? []
    : [SLACK_URL_PROBLEM];
}

/**
 * A Slack address without its last part, which works like a password:
 * anyone with the whole address can post to the channel.
 */
export function maskSlackUrl(url: string): string {
  return url.replace(/\/[^/]+$/, "/…");
}

type MoneyJson = { amount: string; currency: string };
type Person = { name: string; email: string };

/** What the message needs beyond the event. */
export type SlackContext = {
  /** The dashboard, for "Open in Day 1 Partner" links. */
  webUrl: string;
  workspaceId: string;
  /** The event's program's name, when it has one. */
  programName?: string | null;
};

export type SlackEvent = { type: string; data: Record<string, unknown> };

export type SlackMessage = {
  text: string;
  blocks: Array<Record<string, unknown>>;
};

const amount = (value: unknown) => {
  const { amount: minor, currency } = value as MoneyJson;
  return formatMoney({ amount: BigInt(minor), currency });
};

/** Slack's mrkdwn treats &, < and > as markup. */
const mrkdwn = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const who = (person: unknown) => {
  const { name, email } = person as Person;
  return `${mrkdwn(name)} (${mrkdwn(email)})`;
};

const CHANGE_WORDS: Record<string, string> = {
  reviewed_approved: "approved after review",
  reviewed_rejected: "rejected after review",
  adjusted: "adjusted by hand",
  refunded: "reduced: the payment was refunded",
  disputed: "reduced: the payment was disputed",
  refund_reversed: "restored: a refund was undone",
  dispute_reinstated: "restored: the dispute was won",
  superseded: "replaced by an earlier payment",
  catchup_cleared: "cleared after the import catch-up",
};

const AFFILIATE_WORDS: Record<string, string> = {
  approved: "is approved",
  rejected: "was rejected",
  suspended: "is suspended",
  pending: "is waiting for review",
};

type Line = { text: string; page: string };

function affiliateLine(type: string, data: Record<string, unknown>): Line {
  const name = who(data);
  if (type === "affiliate.created") {
    const pending = data.status === "pending";
    return {
      text: pending
        ? `*New affiliate application*: ${name} applied.`
        : `*New affiliate*: ${name} joined.`,
      page: "affiliates",
    };
  }
  const status = AFFILIATE_WORDS[String(data.status)] ?? "changed";
  return { text: `*Affiliate update*: ${name} ${status}.`, page: "affiliates" };
}

function commissionLine(type: string, data: Record<string, unknown>): Line {
  const name = who(data.affiliate);
  if (type === "commission.created") {
    const held = data.status === "held" ? " It's held for your review." : "";
    return {
      text: `*Commission earned*: ${amount(data.earned)} for ${name} on a ${amount(data.sale)} sale.${held}`,
      page: "commissions",
    };
  }
  const change = CHANGE_WORDS[String(data.change)] ?? "updated";
  return {
    text: `*Commission ${change}*: ${name}, now ${amount(data.net)}.`,
    page: "commissions",
  };
}

function payoutLine(type: string, data: Record<string, unknown>): Line {
  const what = {
    "payout.paid": "Payout paid",
    "payout.returned": "Payout came back",
    "payout.cancelled": "Payout cancelled",
  }[type];
  return {
    text: `*${what}*: ${amount(data.amount)} to ${who(data.affiliate)}.`,
    page: "payouts",
  };
}

function lineOf(event: SlackEvent): Line {
  const { type, data } = event;
  if (type.startsWith("affiliate.")) return affiliateLine(type, data);
  if (type.startsWith("commission.")) return commissionLine(type, data);
  if (type.startsWith("payout.")) return payoutLine(type, data);
  if (type === WEBHOOK_TEST_EVENT) {
    return {
      text: "*Day 1 Partner is connected.* Events you picked will be posted here.",
      page: "settings/slack",
    };
  }
  return { text: `*${mrkdwn(type)}*`, page: "" };
}

/** `url` without slashes at its end; a loop, not a regular expression. */
function withoutTrailingSlashes(url: string) {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

/** The Slack message for one event: a line, its program and a link. */
export function slackMessage(
  event: SlackEvent,
  context: SlackContext,
): SlackMessage {
  const line = lineOf(event);
  const base = withoutTrailingSlashes(context.webUrl);
  const link = `${base}/workspaces/${encodeURIComponent(context.workspaceId)}/${line.page}`;
  const program = context.programName
    ? `${mrkdwn(context.programName)} · `
    : "";
  return {
    // The notification's text, and what Slack shows where blocks can't be.
    text: line.text.replaceAll("*", ""),
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: line.text } },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: `${program}<${link}|Open in Day 1 Partner>`,
          },
        ],
      },
    ],
  };
}
