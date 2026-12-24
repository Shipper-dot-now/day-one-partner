import { describe, expect, it } from "vitest";
import {
  SLACK_URL_PROBLEM,
  type SlackContext,
  slackMessage,
  slackUrlProblems,
} from "./slack.ts";

const context: SlackContext = {
  webUrl: "https://app.dayonepartner.com/",
  workspaceId: "org_1",
  programName: "Acme Partners",
};
const dana = { name: "Dana Rivers", email: "dana@example.com" };
const usd = (amount: string) => ({ amount, currency: "USD" });

/** The message's line and its context line. */
function render(type: string, data: Record<string, unknown>, ctx = context) {
  const message = slackMessage({ type, data }, ctx);
  const [section, footer] = message.blocks as [
    { text: { text: string } },
    { elements: [{ text: string }] },
  ];
  return {
    text: message.text,
    line: section.text.text,
    footer: footer.elements[0].text,
  };
}

describe("slackUrlProblems", () => {
  it("takes Slack incoming webhook addresses only", () => {
    expect(
      slackUrlProblems(
        "https://hooks.slack.com/services/T0001/B0002/abcDEF123",
      ),
    ).toEqual([]);
    expect(
      slackUrlProblems("https://hooks.slack-gov.com/services/T1/B2/c3"),
    ).toEqual([]);
    for (const url of [
      "https://hooks.example.com/services/T1/B2/c3",
      "https://hooks.slack.com/workflows/T1/A2/3/x",
      "https://hooks.slack.com/services/T1/B2",
      "https://hooks.slack.com/services/T1/B2/c3?x=1",
      "https://evil.com/hooks.slack.com/services/T1/B2/c3",
    ]) {
      expect(slackUrlProblems(url), url).toEqual([SLACK_URL_PROBLEM]);
    }
    expect(
      slackUrlProblems("http://hooks.slack.com/services/T1/B2/c3"),
    ).not.toEqual([]);
    expect(slackUrlProblems("not a url")).not.toEqual([]);
  });
});

describe("slackMessage", () => {
  it("says who applied, in which program, with a link to the dashboard", () => {
    expect(render("affiliate.created", { ...dana, status: "pending" })).toEqual(
      {
        text: "New affiliate application: Dana Rivers (dana@example.com) applied.",
        line: "*New affiliate application*: Dana Rivers (dana@example.com) applied.",
        footer:
          "Acme Partners · <https://app.dayonepartner.com/workspaces/org_1/affiliates|Open in Day 1 Partner>",
      },
    );
    expect(
      render("affiliate.created", { ...dana, status: "approved" }).line,
    ).toBe("*New affiliate*: Dana Rivers (dana@example.com) joined.");
    expect(
      render("affiliate.updated", { ...dana, status: "suspended" }).line,
    ).toBe("*Affiliate update*: Dana Rivers (dana@example.com) is suspended.");
  });

  it("formats commissions with their money and why they changed", () => {
    const commission = {
      affiliate: dana,
      sale: usd("4900"),
      earned: usd("980"),
      net: usd("980"),
      status: "pending",
    };
    expect(render("commission.created", commission).line).toBe(
      "*Commission earned*: $9.80 for Dana Rivers (dana@example.com) on a $49.00 sale.",
    );
    expect(
      render("commission.created", { ...commission, status: "held" }).line,
    ).toContain("It's held for your review.");
    expect(
      render("commission.updated", {
        ...commission,
        net: usd("0"),
        change: "refunded",
      }).line,
    ).toBe(
      "*Commission reduced: the payment was refunded*: Dana Rivers (dana@example.com), now $0.00.",
    );
    expect(
      render("commission.updated", { ...commission, change: "new_kind" }).line,
    ).toContain("*Commission updated*");
  });

  it("covers payouts and the test event, without a program", () => {
    const payout = { affiliate: dana, amount: usd("12500") };
    const noProgram = { ...context, programName: null };
    expect(render("payout.paid", payout, noProgram)).toMatchObject({
      line: "*Payout paid*: $125.00 to Dana Rivers (dana@example.com).",
      footer:
        "<https://app.dayonepartner.com/workspaces/org_1/payouts|Open in Day 1 Partner>",
    });
    expect(render("payout.returned", payout).line).toContain(
      "Payout came back",
    );
    expect(render("payout.cancelled", payout).line).toContain(
      "Payout cancelled",
    );
    expect(render("webhook.test", {}).line).toContain(
      "Day 1 Partner is connected",
    );
  });

  it("escapes Slack markup in names a person chose", () => {
    const line = render("affiliate.created", {
      name: "<!channel> & <https://x.com|click>",
      email: "a@b.co",
      status: "pending",
    }).line;
    expect(line).toContain(
      "&lt;!channel&gt; &amp; &lt;https://x.com|click&gt;",
    );
    expect(line).not.toContain("<!channel>");
    expect(
      render(
        "affiliate.created",
        { ...dana, status: "pending" },
        {
          ...context,
          programName: "<!here>",
        },
      ).footer,
    ).toMatch(/^&lt;!here&gt; · /);
  });
});
