"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { useAffiliates } from "@/components/program/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCustomerActivation, useCustomerReview } from "./customer-queries";
import { CustomerReviewFields } from "./customer-review-fields";
import {
  customerReviewDefaults,
  customerReviewValues,
} from "./customer-review-values";

export function CustomerReview({
  workspaceId,
  customer,
}: {
  workspaceId: string;
  customer: Schemas["ImportedCustomer"];
}) {
  const [search, setSearch] = useState(customer.profile.promoterEmail ?? "");
  const affiliates = useAffiliates(workspaceId, customer.programId, {
    search,
    status: "all",
  });
  const mutation = useCustomerReview(workspaceId, customer.id);
  const form = useAppForm({
    defaultValues: {
      ...customerReviewDefaults,
      affiliateId: customer.affiliateId ?? "",
      stripeCustomerId:
        customer.stripeCustomerId ?? customer.profile.stripeCustomerId ?? "",
      billingEvidence: customer.billingEvidence ?? "",
      knowledge: customer.historyKnown
        ? ("known" as const)
        : ("unknown" as const),
      commissionedPayments: customer.commissionedPayments?.toString() ?? "",
      firstPaidAt: localDate(customer.firstPaidAt),
      historyEvidence: customer.historyEvidence ?? "",
    },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: customerReviewValues },
    onSubmit: ({ value }) =>
      submitWith(mutation, {
        revision: customer.revision,
        affiliateId: value.affiliateId,
        stripeCustomerId: value.stripeCustomerId,
        billingEvidence: value.billingEvidence,
        termsConfirmed: true,
        history:
          value.knowledge === "unknown"
            ? { knowledge: "unknown" }
            : {
                knowledge: "known",
                commissionedPayments: Number(value.commissionedPayments),
                firstPaidAt: value.firstPaidAt
                  ? new Date(value.firstPaidAt).toISOString()
                  : null,
                evidence: value.historyEvidence,
              },
      }),
  });
  if (customer.activationStatus === "queued")
    return <CustomerActivation workspaceId={workspaceId} customer={customer} />;
  const options =
    affiliates.data?.pages.flatMap((page) =>
      page.affiliates.map((affiliate) => ({
        value: affiliate.id,
        label: `${affiliate.name} (${affiliate.email})`,
      })),
    ) ?? [];
  return (
    <div className="space-y-4 border-t pt-4">
      <Input
        aria-label="Search referrers"
        placeholder="Search referrers by name or email"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <FormError error={affiliates.error} />
      {affiliates.hasNextPage && (
        <Button
          type="button"
          variant="outline"
          disabled={affiliates.isFetchingNextPage}
          onClick={() => {
            void affiliates.fetchNextPage();
          }}
        >
          Load more referrers
        </Button>
      )}
      <form.AppForm>
        <form.Form className="space-y-4">
          <CustomerReviewFields form={form} options={options} />
          <FormError error={mutation.error} />
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Verifying…" : "Verify and save review"}
          </Button>
        </form.Form>
      </form.AppForm>
      <CustomerActivation workspaceId={workspaceId} customer={customer} />
    </div>
  );
}
function CustomerActivation({
  workspaceId,
  customer,
}: {
  workspaceId: string;
  customer: Schemas["ImportedCustomer"];
}) {
  const mutation = useCustomerActivation(workspaceId, customer.id);
  if (customer.activationStatus === "active")
    return (
      <p>
        Commission attribution is active. Existing Stripe subscriptions continue
        billing as usual.
      </p>
    );
  return (
    <div className="space-y-3">
      <FormError error={customer.activationError} />
      <FormError error={mutation.error} />
      <p className="text-muted-foreground text-sm">
        Activation catches up eligible payments after cutover, then continues
        processing Stripe events. It does not create or charge a subscription.
      </p>
      <Button
        type="button"
        disabled={
          customer.issues.length > 0 ||
          customer.activationStatus === "queued" ||
          mutation.isPending
        }
        onClick={() => {
          void submitWith(mutation, customer.revision);
        }}
      >
        {customer.activationStatus === "queued"
          ? "Catching up Stripe payments…"
          : "Activate commission attribution"}
      </Button>
    </div>
  );
}

function localDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}
