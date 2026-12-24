"use client";

import { ApiError } from "@dop/api-client";
import { revalidateLogic, useStore } from "@tanstack/react-form";
import { useState } from "react";
import { z } from "zod";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form/form-parts";
import { useAppForm } from "@/components/form/use-app-form";
import { usePrograms } from "@/components/program/queries";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useAnnouncementAudience, useSendAnnouncement } from "./queries";

const ALL = "all";

const schema = z.object({
  audience: z.string(),
  subject: z
    .string()
    .trim()
    .min(1, "Write a subject.")
    .max(150, "Use at most 150 characters."),
  body: z
    .string()
    .trim()
    .min(1, "Write your message.")
    .max(10_000, "Use at most 10,000 characters."),
});

/** The API's plain-language reason when it gave one. */
const reasonOf = (error: Error | null) =>
  error instanceof ApiError && error.problems[0] ? error.problems[0] : error;

const people = (count: number) =>
  count === 1 ? "1 affiliate" : `${count.toLocaleString()} affiliates`;

function audienceLine(counting: boolean, count: number) {
  if (counting) return "Counting affiliates…";
  if (!count) return "No approved affiliates to send to yet.";
  return `Goes to ${people(count)}, once each, in your company's name.`;
}

/** Who it goes to, from the programs the workspace runs. */
function useAudienceOptions(workspaceId: string) {
  const programs = usePrograms(workspaceId).data ?? [];
  return [
    { value: ALL, label: "Every program's affiliates" },
    ...programs.map((program) => ({
      value: program.id,
      label: `${program.name} only`,
    })),
  ];
}

/**
 * Writes an announcement, sends a test to the sender, then sends it to the
 * approved affiliates after asking. Pressing Enter only ever sends a test.
 */
export function ComposeForm({ workspaceId }: { workspaceId: string }) {
  const send = useSendAnnouncement(workspaceId);
  const options = useAudienceOptions(workspaceId);
  const [done, setDone] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { audience: ALL, subject: "", body: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmitMeta: { test: true },
    onSubmit: async ({ value, meta, formApi }) => {
      setDone(null);
      try {
        const sent = await send.mutateAsync({
          subject: value.subject.trim(),
          body: value.body.trim(),
          ...(value.audience === ALL ? {} : { programId: value.audience }),
          ...(meta.test ? { test: true } : {}),
        });
        if (meta.test) {
          setDone("Test sent to your email. Check how it looks, then send it.");
          return;
        }
        setDone(
          `Sent to ${people(sent.recipients)}. The emails go out over the next few minutes.`,
        );
        formApi.reset();
      } catch {
        // Shown by <FormError error={send.error} />.
      }
    },
  });
  const values = useStore(form.store, (state) => state.values);
  const programId = values.audience === ALL ? null : values.audience;
  const audience = useAnnouncementAudience(workspaceId, programId);
  const count = audience.data ?? 0;
  const ready = Boolean(values.subject.trim() && values.body.trim());
  return (
    <form.AppForm>
      <form.Form className="flex flex-col items-start gap-4">
        <FormError error={reasonOf(send.error)} />
        {done && (
          <Alert>
            <AlertDescription>{done}</AlertDescription>
          </Alert>
        )}
        <form.AppField name="audience">
          {(field) => (
            <field.SelectField
              label="Send to"
              options={options}
              className="w-full max-w-sm"
            />
          )}
        </form.AppField>
        <form.AppField name="subject">
          {(field) => (
            <field.TextField
              label="Subject"
              placeholder="Double commissions this week"
              autoComplete="off"
              className="w-full"
            />
          )}
        </form.AppField>
        <form.AppField name="body">
          {(field) => (
            <field.TextareaField
              label="Message"
              rows={10}
              placeholder={
                "From Monday, every sale you refer pays double.\n\nThanks for everything."
              }
              description="Plain text. Leave a blank line to start a new paragraph. Each email starts with “Hi {their name},” and ends with a button to their affiliate dashboard and a link to stop these emails."
              className="w-full"
            />
          )}
        </form.AppField>
        <p className="text-sm text-muted-foreground">
          {audienceLine(audience.isPending, count)}
        </p>
        <div className="flex flex-wrap gap-2">
          <form.SubmitButton
            pendingLabel="Sending…"
            variant="outline"
            size="sm"
          >
            Send me a test
          </form.SubmitButton>
          <ConfirmAction
            label={count ? `Send to ${people(count)}` : "Send"}
            title="Send this announcement?"
            description={`It goes to ${people(count)} now, in your company's name. Emails can't be taken back, so send yourself a test first if you haven't.`}
            confirmLabel="Send now"
            variant="default"
            pending={send.isPending || !ready || !count}
            onConfirm={(close) => {
              void form.handleSubmit({ test: false }).then(close);
            }}
          />
        </div>
      </form.Form>
    </form.AppForm>
  );
}
