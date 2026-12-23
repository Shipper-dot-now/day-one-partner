"use client";

import type { Schemas } from "@dop/api-client";
import { ApiError } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useConfirmPayoutProfile,
  usePayoutProfile,
  useSavePayoutProfile,
} from "./portal-queries";

const methods = [
  { value: "paypal", label: "PayPal" },
  { value: "wise", label: "Wise" },
] as const;

const Details = z.object({
  method: z.enum(["paypal", "wise"]),
  email: z.email("Enter the email address of your account.").max(254),
  accountName: z
    .string()
    .trim()
    .min(1, "Enter the name on your account.")
    .max(100, "Keep it under 100 characters."),
});

const Code = z.object({
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from the email."),
});

/** Why a code was refused, in the affiliate's words. */
const codeProblems: Record<string, string> = {
  wrong_code: "That code isn't right. Check the email and try again.",
  expired: "That code has expired. Save your new details again for a new one.",
  too_many_attempts:
    "Too many wrong codes. Save your new details again for a new one.",
  no_change: "There's no change waiting. Save your new details again.",
};

function explained(error: Error | null): Error | string | null {
  if (!(error instanceof ApiError)) return error;
  return codeProblems[error.message] ?? error;
}

/** The code we emailed, to confirm a change to where they're paid. */
function ConfirmChange({
  current,
  pending,
  onDone,
}: {
  current: Schemas["PayoutProfile"] | null;
  pending: Schemas["PayoutProfile"];
  onDone: () => void;
}) {
  const confirm = useConfirmPayoutProfile(onDone);
  const form = useAppForm({
    defaultValues: { code: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: Code },
    onSubmit: ({ value }) => submitWith(confirm, value.code),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <p className="text-sm">
          To keep your money safe, we emailed you a code. Enter it to start
          being paid to {pending.email}.
        </p>
        <FormError error={explained(confirm.error)} />
        <form.AppField name="code">
          {(field) => (
            <field.TextField
              label="Code from the email"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
            />
          )}
        </form.AppField>
        <div className="flex flex-wrap gap-2">
          <form.SubmitButton pendingLabel="Confirming…">
            Confirm change
          </form.SubmitButton>
          <Button type="button" variant="ghost" onClick={onDone}>
            {current ? "Keep my current details" : "Not now"}
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  );
}

function DetailsForm({
  profile,
}: {
  profile: Schemas["PayoutProfile"] | null;
}) {
  const save = useSavePayoutProfile();
  const pending = save.data?.pending ?? null;
  const form = useAppForm({
    defaultValues: profile ?? {
      method: "paypal" as Schemas["PayoutProfile"]["method"],
      email: "",
      accountName: "",
    },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: Details },
    onSubmit: ({ value }) => submitWith(save, Details.parse(value)),
  });
  if (pending)
    return (
      <ConfirmChange
        current={profile}
        pending={pending}
        onDone={() => save.reset()}
      />
    );
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <FormError error={save.error} />
        <form.AppField name="method">
          {(field) => (
            <field.SelectField label="Pay me with" options={methods} />
          )}
        </form.AppField>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label="Account email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
            />
          )}
        </form.AppField>
        <form.AppField name="accountName">
          {(field) => (
            <field.TextField label="Name on the account" autoComplete="name" />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Saving…">
          Save details
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}

/**
 * The form once the saved details are known: if they can't be loaded, an
 * empty form would look like none were ever saved.
 */
function ProfileBody({
  profile,
}: {
  profile: ReturnType<typeof usePayoutProfile>;
}) {
  if (profile.isError)
    return (
      <QueryReadError
        subject="your payout details"
        retry={() => void profile.refetch()}
        hint="Try again in a moment."
      />
    );
  if (profile.isPending) return <Skeleton className="h-48 w-full" />;
  return <DetailsForm profile={profile.data ?? null} />;
}

/** Where the affiliate wants the companies they work with to pay them. */
export function PayoutDetailsCard() {
  const profile = usePayoutProfile();
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Where to pay you</h2>
        </CardTitle>
        <CardDescription>
          No rush: add these any time before your first payout. Companies you
          join or share with pay you here, and payouts already on their way keep
          the details they were made with.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ProfileBody profile={profile} />
      </CardContent>
    </Card>
  );
}
