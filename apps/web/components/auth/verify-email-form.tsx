"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { authClient, unwrap } from "@/lib/auth-client";
import { safeNext } from "@/lib/safe-next";

/** Seconds before another code can be asked for. */
const RESEND_AFTER = 60;

const CodeForm = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter the 6-digit code from the email."),
});

/** Counts down the seconds until another code can be sent. */
function useCooldown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return { left, start: () => setLeft(RESEND_AFTER) };
}

/**
 * The code from the email's link, which carries it after `#` (never sent
 * to a server). It's dropped from the address once read, and only filled
 * in: the person still presses Continue, so a mail scanner opening the
 * link can't use the code up.
 */
function useCodeFromLink(fill: (code: string) => void) {
  useEffect(() => {
    const code = new URLSearchParams(window.location.hash.slice(1)).get("code");
    if (!code) return;
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    if (/^\d{6}$/.test(code)) fill(code);
  }, [fill]);
}

/** Asks for a new code; with `?send=1`, once as the page opens. */
function useResend(email: string) {
  const sendFirst = useSearchParams().get("send") === "1";
  const cooldown = useCooldown();
  const resend = useMutation({
    mutationFn: () =>
      unwrap(
        authClient.emailOtp.sendVerificationOtp({
          email,
          type: "email-verification",
        }),
      ),
    onSuccess: () => {
      cooldown.start();
      toast.success("We sent you a new code.");
    },
  });
  const sent = useRef(false);
  useEffect(() => {
    if (!sendFirst || !email || sent.current) return;
    sent.current = true;
    resend.mutate();
  }, [sendFirst, email, resend]);
  return { resend, cooldown };
}

/**
 * The step after signing up: enter the 6-digit code we emailed. Getting it
 * right confirms the email and signs the person in, then sends them on to
 * `?next=`.
 */
export function VerifyEmailForm() {
  const params = useSearchParams();
  const email = params.get("email") ?? "";
  const next = safeNext(params.get("next"));
  const { resend, cooldown } = useResend(email);
  const verify = useMutation({
    mutationFn: ({ code }: { code: string }) =>
      unwrap(authClient.emailOtp.verifyEmail({ email, otp: code.trim() })),
    // A full load, so the next page reads the new session cookie.
    onSuccess: () => window.location.assign(next),
  });
  const form = useAppForm({
    defaultValues: { code: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: CodeForm },
    onSubmit: ({ value }) => submitWith(verify, value),
  });
  const fill = useCallback(
    (code: string) => form.setFieldValue("code", code),
    [form],
  );
  useCodeFromLink(fill);

  if (!email) {
    return (
      <p className="text-muted-foreground text-sm">
        This link is missing its email address.{" "}
        <Link href="/sign-in" className="underline underline-offset-4">
          Sign in
        </Link>{" "}
        to get a new code.
      </p>
    );
  }
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-6">
        <div className="space-y-1">
          <h1 className="font-semibold text-3xl tracking-tight">
            Check your email
          </h1>
          <p className="text-muted-foreground text-sm">
            We sent a 6-digit code to{" "}
            <span className="font-medium text-foreground">{email}</span>. It
            works for 10 minutes.
          </p>
        </div>
        <FormError error={verify.error ?? resend.error} />
        <FieldGroup>
          <form.AppField name="code">
            {(field) => (
              <field.TextField
                label="Verification code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
              />
            )}
          </form.AppField>
          <form.SubmitButton size="lg" pendingLabel="Checking…">
            Continue
          </form.SubmitButton>
        </FieldGroup>
        <div className="flex flex-col items-center gap-2 text-muted-foreground text-sm">
          <Button
            type="button"
            variant="link"
            disabled={resend.isPending || cooldown.left > 0}
            onClick={() => resend.mutate()}
          >
            {cooldown.left > 0
              ? `Send a new code in ${cooldown.left}s`
              : "Didn't get it? Send a new code"}
          </Button>
          <p>
            Already have an account?{" "}
            <Link
              href={`/sign-in?next=${encodeURIComponent(next)}`}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              Sign in
            </Link>
          </p>
        </div>
      </form.Form>
    </form.AppForm>
  );
}
