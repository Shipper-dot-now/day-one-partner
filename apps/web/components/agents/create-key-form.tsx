"use client";

import { ApiError } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { useCreateApiKey } from "./queries";

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name the key after the tool that will use it.")
    .max(60, "Use at most 60 characters."),
});

/** The API's plain-language reason when it gave one, such as the key cap. */
const reasonOf = (error: Error | null) =>
  error instanceof ApiError && error.problems[0] ? error.problems[0] : error;

/** Names and creates a key; `onCreated` gets it, shown this once. */
export function CreateKeyForm({
  workspaceId,
  onCreated,
}: {
  workspaceId: string;
  onCreated: (key: string) => void;
}) {
  const create = useCreateApiKey(workspaceId, (key) => {
    onCreated(key);
    form.reset();
  });
  const form = useAppForm({
    defaultValues: { name: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(create, { name: value.name.trim() }),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col items-start gap-4">
        <FormError error={reasonOf(create.error)} />
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label="Key name"
              placeholder="Claude Code"
              description="Say which tool or script will use it, so you know what breaks if you revoke it."
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Creating…">
          Create API key
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
