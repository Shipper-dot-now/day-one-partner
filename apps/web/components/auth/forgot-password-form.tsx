"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { authClient, unwrap } from "@/lib/auth-client";
import { RecoveryHeading, RecoveryLink } from "./recovery-parts";
import { useTurnstile } from "./turnstile";

const schema = z.object({ email: z.email("Enter a valid email address.") });

export function ForgotPasswordForm() {
  const turnstile = useTurnstile();
  const request = useMutation({
    mutationFn: (values: z.infer<typeof schema>) =>
      unwrap(
        authClient.requestPasswordReset({
          email: values.email,
          redirectTo: `${window.location.origin}/reset-password`,
          fetchOptions: { headers: turnstile.headers() },
        }),
      ),
  });
  const form = useAppForm({
    defaultValues: { email: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(request, value),
  });

  if (request.isSuccess) {
    return (
      <div className="flex flex-col gap-6" role="status">
        <RecoveryHeading
          title="Check your email"
          description="If an account uses that email, we'll send a password reset link. Check your spam folder too."
        />
        <RecoveryLink />
      </div>
    );
  }

  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-6">
        <RecoveryHeading
          title="Forgot your password?"
          description="Enter your email and we'll send you a reset link."
        />
        <FormError error={request.error} />
        <FieldGroup>
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                label="Work email"
                type="email"
                autoComplete="email"
              />
            )}
          </form.AppField>
          {turnstile.element}
          <form.SubmitButton size="lg" pendingLabel="Sending…">
            Send reset link
          </form.SubmitButton>
        </FieldGroup>
        <RecoveryLink />
      </form.Form>
    </form.AppForm>
  );
}
