"use client";

import { ApiError } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { useSendSiteCode, useSiteSignIn } from "./site-session";

type StoredPass = { pass: string; expiresAt: string };

/** What went wrong, in words, in place of the API's error code. */
function explained(error: Error | null): Error | string | null {
  if (!(error instanceof ApiError)) return error;
  if (error.message === "wrong_code") {
    return "That code is wrong or has expired. Check the latest email, or ask for a new code. After 5 wrong codes, wait 15 minutes first.";
  }
  if (error.status === 429) {
    return "Too many tries. Wait a minute and try again.";
  }
  return error;
}

const emailSchema = z.object({
  name: z.string().trim().max(100),
  email: z.email("Enter your email address."),
});
const codeSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from the email."),
});

function EmailStep({
  hostname,
  slug,
  onSent,
}: {
  hostname: string;
  slug?: string;
  onSent: (sent: { email: string; name: string }) => void;
}) {
  const send = useSendSiteCode(hostname, (email) =>
    onSent({ email, name: form.state.values.name }),
  );
  const form = useAppForm({
    defaultValues: { name: "", email: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: emailSchema },
    onSubmit: ({ value }) =>
      submitWith(send, { email: value.email.trim(), slug }),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <FormError error={explained(send.error)} />
        {slug && (
          <form.AppField name="name">
            {(field) => (
              <field.TextField label="Your name" autoComplete="name" />
            )}
          </form.AppField>
        )}
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label="Email"
              type="email"
              autoComplete="email"
              description="We'll email you a code. No password needed."
            />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Sending…">
          {slug ? "Apply" : "Email me a code"}
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}

function CodeStep({
  hostname,
  slug,
  sent,
  onSignedIn,
  onBack,
}: {
  hostname: string;
  slug?: string;
  sent: { email: string; name: string };
  onSignedIn: (pass: StoredPass) => void;
  onBack: () => void;
}) {
  const signIn = useSiteSignIn(hostname, onSignedIn);
  const form = useAppForm({
    defaultValues: { code: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: codeSchema },
    onSubmit: ({ value }) =>
      submitWith(signIn, {
        email: sent.email,
        code: value.code.trim(),
        slug,
        name: sent.name.trim() || undefined,
      }),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <p className="text-muted-foreground text-sm">
          {slug
            ? `We sent a 6-digit code to ${sent.email}.`
            : `If ${sent.email} can sign in here, a 6-digit code is on its way.`}
        </p>
        <FormError error={explained(signIn.error)} />
        <form.AppField name="code">
          {(field) => (
            <field.TextField
              label="Code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
            />
          )}
        </form.AppField>
        <div className="flex flex-wrap gap-2">
          <form.SubmitButton pendingLabel="Checking…">
            Continue
          </form.SubmitButton>
          <Button type="button" variant="ghost" onClick={onBack}>
            Use another email
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  );
}

/**
 * Signs an affiliate in to the company's portal with a code emailed to
 * them: from a program's page (`slug`), it applies them to it as well.
 */
export function SiteSignIn({
  hostname,
  slug,
  sent,
  onSent,
  onSignedIn,
}: {
  hostname: string;
  slug?: string;
  sent: { email: string; name: string } | null;
  onSent: (sent: { email: string; name: string } | null) => void;
  onSignedIn: (pass: StoredPass) => void;
}) {
  return sent ? (
    <CodeStep
      hostname={hostname}
      slug={slug}
      sent={sent}
      onSignedIn={onSignedIn}
      onBack={() => onSent(null)}
    />
  ) : (
    <EmailStep hostname={hostname} slug={slug} onSent={onSent} />
  );
}
