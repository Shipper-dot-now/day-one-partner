"use client";

import { ApiError } from "@dop/api-client";
import { WEBHOOK_EVENT_TYPES, webhookUrlProblems } from "@dop/core";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { eventLabels } from "./event-labels";
import { useCreateWebhookEndpoint } from "./queries";

const schema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Enter the address to send events to.")
    .superRefine((url, ctx) => {
      const [problem] = webhookUrlProblems(url);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
  description: z.string().trim().max(200, "Use at most 200 characters."),
  eventTypes: z.array(z.enum(WEBHOOK_EVENT_TYPES)),
});

/** The API's plain-language reason when it gave one. */
const reasonOf = (error: Error | null) =>
  error instanceof ApiError && error.problems[0] ? error.problems[0] : error;

/** Which events to send; none ticked means every event. */
export function EventChoices({
  value,
  onChange,
}: {
  value: string[];
  onChange: (value: (typeof WEBHOOK_EVENT_TYPES)[number][]) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">Events</legend>
      <p className="text-sm text-muted-foreground">
        Tick none to get every event, including ones added later.
      </p>
      {WEBHOOK_EVENT_TYPES.map((type) => (
        <label key={type} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={value.includes(type)}
            onChange={(event) =>
              onChange(
                WEBHOOK_EVENT_TYPES.filter((each) =>
                  each === type ? event.target.checked : value.includes(each),
                ),
              )
            }
          />
          <span>
            <code>{type}</code>{" "}
            <span className="text-muted-foreground">{eventLabels[type]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Adds an endpoint; `onCreated` gets its signing secret, shown once. */
export function CreateEndpointForm({
  workspaceId,
  onCreated,
}: {
  workspaceId: string;
  onCreated: (secret: string) => void;
}) {
  const create = useCreateWebhookEndpoint(workspaceId, (secret) => {
    onCreated(secret);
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
              label="Endpoint URL"
              placeholder="https://hooks.example.com/day-one-partner"
              description="A public https address. We sign each request so you can check it came from us."
              autoComplete="off"
              className="w-full"
            />
          )}
        </form.AppField>
        <form.AppField name="description">
          {(field) => (
            <field.TextField
              label="Description (optional)"
              placeholder="Zapier: new commissions to Slack"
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
          Add endpoint
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
