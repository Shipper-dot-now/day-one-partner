"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { SavedMessage, SettingsCard } from "@/components/account/settings-card";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { authClient, unwrap } from "@/lib/auth-client";
import { invalidateWorkspace } from "./queries";

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your company name.")
    .max(100, "Use at most 100 characters."),
});

export function CompanyForm({
  workspaceId,
  name,
}: {
  workspaceId: string;
  name: string;
}) {
  const queryClient = useQueryClient();
  const update = useMutation({
    mutationFn: (values: z.infer<typeof schema>) =>
      unwrap(
        authClient.organization.update({
          organizationId: workspaceId,
          data: { name: values.name.trim() },
        }),
      ),
    onSuccess: () => invalidateWorkspace(queryClient, workspaceId),
  });
  const form = useAppForm({
    defaultValues: { name },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(update, value),
  });
  return (
    <SettingsCard
      title="Company"
      description="This name appears throughout your workspace."
    >
      <form.AppForm>
        <form.Form className="flex flex-col items-start gap-5">
          <FormError error={update.error} />
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Company name"
                autoComplete="organization"
              />
            )}
          </form.AppField>
          <form.SubmitButton pendingLabel="Saving…">
            Save company name
          </form.SubmitButton>
          {update.isSuccess && (
            <SavedMessage>Company name updated.</SavedMessage>
          )}
        </form.Form>
      </form.AppForm>
    </SettingsCard>
  );
}
