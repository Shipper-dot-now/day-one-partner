"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { authClient } from "@/lib/auth-client";
import { passwordSchema } from "@/lib/password-schema";
import { RecoveryHeading, RecoveryLink } from "./recovery-parts";

const schema = z
  .object({ password: passwordSchema, confirmPassword: z.string() })
  .refine((values) => values.password === values.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });
const invalidLink =
  "This reset link is invalid or has expired. Request a new one.";

async function resetPassword(token: string, newPassword: string) {
  const { error } = await authClient.resetPassword({ token, newPassword });
  if (error) {
    throw new Error(
      error.code === "INVALID_TOKEN" ? invalidLink : error.message,
    );
  }
}

function RecoveryResult({ success }: { success: boolean }) {
  return (
    <div className="flex flex-col gap-6" role="status">
      <RecoveryHeading
        title={success ? "Password updated" : "Request a new reset link"}
        description={success ? "Sign in with your new password." : invalidLink}
      />
      {success ? (
        <RecoveryLink />
      ) : (
        <RecoveryLink href="/forgot-password">
          Request a reset link
        </RecoveryLink>
      )}
    </div>
  );
}

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const reset = useMutation({
    mutationFn: (values: z.infer<typeof schema>) =>
      resetPassword(token, values.password),
  });
  const form = useAppForm({
    defaultValues: { password: "", confirmPassword: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(reset, value),
  });

  if (!token || params.has("error")) return <RecoveryResult success={false} />;
  if (reset.isSuccess) return <RecoveryResult success />;

  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-6">
        <RecoveryHeading
          title="Reset your password"
          description="Choose a new password for your account."
        />
        <FormError error={reset.error} />
        <FieldGroup>
          <form.AppField name="password">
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
                label="Confirm password"
                type="password"
                autoComplete="new-password"
              />
            )}
          </form.AppField>
          <form.SubmitButton size="lg" pendingLabel="Updating…">
            Reset password
          </form.SubmitButton>
        </FieldGroup>
        <RecoveryLink href="/forgot-password">
          Request a new reset link
        </RecoveryLink>
      </form.Form>
    </form.AppForm>
  );
}
