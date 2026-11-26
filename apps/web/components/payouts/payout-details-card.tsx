"use client";

import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { QueryReadError } from "@/components/query-read-error";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePayoutProfile, useSavePayoutProfile } from "./portal-queries";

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

function DetailsForm({
  profile,
}: {
  profile: Schemas["PayoutProfile"] | null;
}) {
  const save = useSavePayoutProfile();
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

/** Where the affiliate wants every company to pay them. */
export function PayoutDetailsCard() {
  const profile = usePayoutProfile();
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Where to pay you</h2>
        </CardTitle>
        <CardDescription>
          No rush: add these any time before your first payout. Every company
          you promote pays you here, and payouts already on their way keep the
          details they were made with.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ProfileBody profile={profile} />
      </CardContent>
    </Card>
  );
}
