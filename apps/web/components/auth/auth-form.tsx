"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { AuthError, authClient, unwrap } from "@/lib/auth-client";
import { oauthResumePath } from "@/lib/oauth-flow";
import { passwordSchema } from "@/lib/password-schema";
import { safeNext } from "@/lib/safe-next";
import { signInErrorMessage } from "@/lib/sign-in-errors";
import { verifyEmailPath } from "@/lib/verify-email";
import { SocialSignIn } from "./social-sign-in";
import { useTurnstile } from "./turnstile";

type Mode = "sign-in" | "sign-up";

const copy = {
  "sign-in": {
    title: "Welcome back",
    subtitle: "Sign in to your workspace.",
    submit: "Sign in",
    switchPrompt: "New to Day One Partner?",
    switchLabel: "Create an account",
    switchPath: "/sign-up",
  },
  "sign-up": {
    title: "Create your account",
    subtitle: "Start your affiliate program in minutes.",
    submit: "Create account",
    switchPrompt: "Already have an account?",
    switchLabel: "Sign in",
    switchPath: "/sign-in",
  },
} as const;

const email = z.email("Enter a valid email address.");

/** Mirrors the API's Better Auth password rules. */
const schemas = {
  "sign-in": z.object({
    name: z.string(),
    email,
    password: z.string().min(1, "Enter your password."),
  }),
  "sign-up": z.object({
    name: z.string().trim().min(1, "Enter your name."),
    email,
    password: passwordSchema,
  }),
} as const;

type Credentials = { name: string; email: string; password: string };

/**
 * Signs in or up. A new account, or one whose email isn't confirmed yet,
 * has no session until it enters the code we email it: then this says so.
 */
async function authenticate(
  mode: Mode,
  { name, ...credentials }: Credentials,
  headers: Record<string, string>,
): Promise<{ confirmEmail: boolean }> {
  const fetchOptions = { headers };
  if (mode === "sign-up") {
    await unwrap(
      authClient.signUp.email({
        ...credentials,
        name: name.trim(),
        fetchOptions,
      }),
    );
    return { confirmEmail: true };
  }
  try {
    await unwrap(authClient.signIn.email({ ...credentials, fetchOptions }));
    return { confirmEmail: false };
  } catch (error) {
    // Signing in unconfirmed emails a new code (sendOnSignIn).
    if (error instanceof AuthError && error.code === "EMAIL_NOT_VERIFIED") {
      return { confirmEmail: true };
    }
    throw error;
  }
}

function SwitchMode({ mode, next }: { mode: Mode; next: string }) {
  const text = copy[mode];
  const query = next === "/" ? "" : `?next=${encodeURIComponent(next)}`;
  return (
    <p className="text-center text-muted-foreground text-sm">
      {text.switchPrompt}{" "}
      <Link
        href={`${text.switchPath}${query}`}
        className="font-medium text-foreground underline-offset-4 hover:underline"
      >
        {text.switchLabel}
      </Link>
    </p>
  );
}

/** Email and password sign-in or sign-up, returning to `?next=` afterwards. */
export function AuthForm({ mode }: { mode: Mode }) {
  const params = useSearchParams();
  // An AI agent's authorization sends people here with its own query, to
  // be resumed once they're signed in.
  const next = oauthResumePath(params) ?? safeNext(params.get("next"));
  const googleError = signInErrorMessage(params.get("error"));
  const text = copy[mode];
  const turnstile = useTurnstile();
  const router = useRouter();
  const auth = useMutation({
    mutationFn: (values: Credentials) =>
      authenticate(mode, values, turnstile.headers()),
    onSuccess: ({ confirmEmail }, values) => {
      if (confirmEmail) {
        router.push(verifyEmailPath({ email: values.email.trim(), next }));
        return;
      }
      // A full load, not a client-side navigation: the next page must read
      // the new session cookie, not the signed-out state cached in this tab.
      window.location.assign(next);
    },
  });
  const form = useAppForm({
    defaultValues: { name: "", email: "", password: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schemas[mode] },
    onSubmit: ({ value }) => submitWith(auth, value),
  });

  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-6">
        <div className="space-y-1">
          <h1 className="font-semibold text-3xl tracking-tight">
            {text.title}
          </h1>
          <p className="text-muted-foreground text-sm">{text.subtitle}</p>
        </div>
        <FormError error={auth.error ?? googleError} />
        <SocialSignIn next={next} />
        <FieldGroup>
          {mode === "sign-up" && (
            <form.AppField name="name">
              {(field) => (
                <field.TextField label="Your name" autoComplete="name" />
              )}
            </form.AppField>
          )}
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                label="Work email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
              />
            )}
          </form.AppField>
          <form.AppField name="password">
            {(field) => (
              <field.TextField
                label="Password"
                type="password"
                autoComplete={
                  mode === "sign-in" ? "current-password" : "new-password"
                }
                description={
                  mode === "sign-up" ? "At least 10 characters." : undefined
                }
              />
            )}
          </form.AppField>
          {mode === "sign-in" && (
            <Link
              href="/forgot-password"
              className="self-end text-sm underline-offset-4 hover:underline"
            >
              Forgot password?
            </Link>
          )}
          {turnstile.element}
          <form.SubmitButton size="lg" pendingLabel="Please wait…">
            {text.submit}
          </form.SubmitButton>
        </FieldGroup>
        <SwitchMode mode={mode} next={next} />
      </form.Form>
    </form.AppForm>
  );
}
