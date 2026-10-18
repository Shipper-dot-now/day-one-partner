"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { authClient, unwrap } from "@/lib/auth-client";
import { SavedMessage, SettingsCard } from "./settings-card";

const schema = z.object({ email: z.email("Enter a valid email address.") });

export function EmailForm({ email }: { email: string }) {
  const change = useMutation({
    mutationFn: (values: z.infer<typeof schema>) =>
      unwrap(
        authClient.changeEmail({
          newEmail: values.email,
          callbackURL: "/settings/account",
        }),
      ),
  });
  const form = useAppForm({
    defaultValues: { email },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(change, value),
  });
  return (
    <SettingsCard
      title="Email address"
      description="Confirm your new address before it becomes your sign-in email."
    >
      <form.AppForm>
        <form.Form className="flex flex-col items-start gap-5">
          <p className="text-sm text-muted-foreground">
            Current email: {email}
          </p>
          <FormError error={change.error} />
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                label="New email address"
                type="email"
                autoComplete="email"
              />
            )}
          </form.AppField>
          <form.SubmitButton pendingLabel="Sending…">
            Change email
          </form.SubmitButton>
          {change.isSuccess && (
            <SavedMessage>
              Check your new inbox for a verification link. Your current email
              stays active until you confirm.
            </SavedMessage>
          )}
        </form.Form>
      </form.AppForm>
    </SettingsCard>
  );
}
