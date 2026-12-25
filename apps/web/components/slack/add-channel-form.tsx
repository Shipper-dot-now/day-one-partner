"use client";

import { ApiError } from "@dop/api-client";
import { slackUrlProblems, WEBHOOK_EVENT_TYPES } from "@dop/core";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { EventChoices } from "@/components/webhooks/create-endpoint-form";
import { useCreateWebhookEndpoint } from "@/components/webhooks/queries";

const schema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Paste the channel's webhook address from Slack.")
    .superRefine((url, ctx) => {
      const [problem] = slackUrlProblems(url);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
  description: z.string().trim().max(200, "Use at most 200 characters."),
  eventTypes: z.array(z.enum(WEBHOOK_EVENT_TYPES)),
});

/** The API's plain-language reason when it gave one. */
const reasonOf = (error: Error | null) =>
  error instanceof ApiError && error.problems[0] ? error.problems[0] : error;

/** Adds a Slack channel: its incoming webhook address and the events. */
export function AddChannelForm({
  workspaceId,
  onAdded,
}: {
  workspaceId: string;
  onAdded: () => void;
}) {
  const create = useCreateWebhookEndpoint(workspaceId, () => {
    onAdded();
    form.reset();
  });
  const form = useAppForm({
    defaultValues: {
      url: "",
      description: "",
      eventTypes: [] as (typeof WEBHOOK_EVENT_TYPES)[number][],
    },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) =>
      submitWith(create, {
        url: value.url.trim(),
        kind: "slack",
        eventTypes: value.eventTypes,
        ...(value.description.trim()
          ? { description: value.description.trim() }
          : {}),
      }),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col items-start gap-4">
        <FormError error={reasonOf(create.error)} />
        <form.AppField name="url">
          {(field) => (
            <field.TextField
              label="Slack webhook address"
              placeholder="https://hooks.slack.com/services/…"
              description="Treat it like a password: anyone with it can post to the channel."
              autoComplete="off"
              className="w-full"
            />
          )}
        </form.AppField>
        <form.AppField name="description">
          {(field) => (
            <field.TextField
              label="Channel name (optional)"
              placeholder="#partners"
              autoComplete="off"
              className="w-full"
            />
          )}
        </form.AppField>
        <form.Field name="eventTypes">
          {(field) => (
            <EventChoices
              value={field.state.value}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
        <form.SubmitButton pendingLabel="Adding…">
          Add channel
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
