"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { authClient, unwrap } from "@/lib/auth-client";
import { passwordSchema } from "@/lib/password-schema";
import { SavedMessage, SettingsCard } from "./settings-card";

const schema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password."),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

function ChangePasswordForm() {
  const change = useMutation({
    mutationFn: ({ currentPassword, newPassword }: z.infer<typeof schema>) =>
      unwrap(
        authClient.changePassword({
          currentPassword,
          newPassword,
          revokeOtherSessions: true,
        }),
      ),
    onSuccess: () => form.reset(),
  });
  const form = useAppForm({
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(change, value),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col items-start gap-5">
        <FormError error={change.error} />
        <form.AppField name="currentPassword">
          {(field) => (
            <field.TextField
              label="Current password"
              type="password"
              autoComplete="current-password"
            />
          )}
        </form.AppField>
        <form.AppField name="newPassword">
          {(field) => (
            <field.TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              description="At least 10 characters."
            />
          )}
        </form.AppField>
        <form.AppField name="confirmPassword">
          {(field) => (
            <field.TextField
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
            />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Updating…">
          Update password
        </form.SubmitButton>
        {change.isSuccess && (
          <SavedMessage>
            Password updated. Your other sessions have been signed out.
          </SavedMessage>
        )}
      </form.Form>
    </form.AppForm>
  );
}

export function PasswordForm({ userId }: { userId: string }) {
  const accounts = useQuery({
    queryKey: ["account-sign-in-methods", userId],
    queryFn: () => unwrap(authClient.listAccounts()),
  });
  const hasPassword = accounts.data?.some(
    (account) => account.providerId === "credential",
  );
  return (
    <SettingsCard
      title="Password"
      description="Changing your password signs you out on other devices."
    >
      <FormError error={accounts.error} />
      {accounts.isPending && (
        <p className="text-sm text-muted-foreground">
          Loading sign-in methods…
        </p>
      )}
      {hasPassword && <ChangePasswordForm />}
      {accounts.isSuccess && !hasPassword && (
        <p className="text-sm text-muted-foreground">
          You sign in with Google. To add a password,{" "}
          <Link
            href="/forgot-password"
            className="font-medium underline underline-offset-4"
          >
            request a password reset link
          </Link>
          .
        </p>
      )}
    </SettingsCard>
  );
}
