"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

type Scope = { workspaceId: string; affiliateId: string };

const schema = z.object({
  stripeCustomerId: z
    .string()
    .trim()
    .regex(
      /^cus_[A-Za-z0-9]+$/,
      "Enter the customer ID from Stripe, starting with cus_.",
    )
    .max(255),
});

function useCreditCustomer(scope: Scope, onDone: () => void) {
  return useMutation({
    mutationFn: (values: z.infer<typeof schema>) =>
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/customers",
          {
            params: { path: scope },
            body: { stripeCustomerId: values.stripeCustomerId.trim() },
          },
        ),
      ),
    onSuccess: () => {
      toast.success("Customer credited. Their payments from now on earn.");
      onDone();
    },
  });
}

function creditError(error: Error | null): string | null {
  if (!error) return null;
  if (error instanceof ApiError && error.problems.length > 0)
    return error.problems.join(" ");
  return "Couldn't credit the customer. Try again.";
}

function CreditForm({
  scope,
  name,
  onDone,
}: {
  scope: Scope;
  name: string;
  onDone: () => void;
}) {
  const credit = useCreditCustomer(scope, onDone);
  const form = useAppForm({
    defaultValues: { stripeCustomerId: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(credit, value),
  });
  return (
    <form.AppForm>
      <form.Form
        aria-label="Credit a customer"
        className="space-y-3 rounded-md border p-4"
      >
        <p className="text-muted-foreground text-sm">
          For a referral that wasn't tracked, or an imported customer that
          couldn't be matched. The customer's payments from now on earn
          commission for {name}; earlier payments don't. A customer already
          credited to someone stays with them.
        </p>
        <form.AppField name="stripeCustomerId">
          {(field) => (
            <field.TextField
              label="Stripe customer ID"
              placeholder="cus_..."
              description="Open the customer in Stripe and copy their ID."
            />
          )}
        </form.AppField>
        <FormError error={creditError(credit.error)} />
        <div className="flex gap-2">
          <form.SubmitButton size="sm" pendingLabel="Crediting…">
            Credit customer
          </form.SubmitButton>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  );
}

/** For managers: credit a Stripe customer to an approved affiliate by hand. */
export function CreditCustomer({
  scope,
  name,
}: {
  scope: Scope;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="basis-full space-y-3">
      {open ? (
        <CreditForm scope={scope} name={name} onDone={() => setOpen(false)} />
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
          Credit a customer
        </Button>
      )}
    </div>
  );
}
