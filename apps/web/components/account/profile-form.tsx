"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { authClient, unwrap } from "@/lib/auth-client";
import { SavedMessage, SettingsCard } from "./settings-card";

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your name.")
    .max(100, "Use at most 100 characters."),
});

export function ProfileForm({ name }: { name: string }) {
  const queryClient = useQueryClient();
  const update = useMutation({
    mutationFn: (values: z.infer<typeof schema>) =>
      unwrap(authClient.updateUser(values)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["workspace"] }),
  });
  const form = useAppForm({
    defaultValues: { name },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(update, { name: value.name.trim() }),
  });
  return (
    <SettingsCard
      title="Profile"
      description="Your name appears in your workspaces."
    >
      <form.AppForm>
        <form.Form className="flex flex-col items-start gap-5">
          <FormError error={update.error} />
          <form.AppField name="name">
            {(field) => (
              <field.TextField label="Your name" autoComplete="name" />
            )}
          </form.AppField>
          <form.SubmitButton pendingLabel="Saving…">
            Save name
          </form.SubmitButton>
          {update.isSuccess && <SavedMessage>Name updated.</SavedMessage>}
        </form.Form>
      </form.AppForm>
    </SettingsCard>
  );
}
