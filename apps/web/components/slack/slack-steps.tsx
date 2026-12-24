/** How to get a channel's incoming webhook address in Slack. */
export function SlackSteps() {
  return (
    <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground">
      <li>
        In Slack, open{" "}
        <a
          href="https://api.slack.com/apps?new_app=1"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          Create an app
        </a>
        , choose <strong>From scratch</strong>, name it (say, Day 1 Partner) and
        pick your workspace.
      </li>
      <li>
        Under <strong>Incoming Webhooks</strong>, switch them on, then{" "}
        <strong>Add New Webhook</strong> and choose the channel.
      </li>
      <li>Copy the webhook address and paste it below.</li>
    </ol>
  );
}
