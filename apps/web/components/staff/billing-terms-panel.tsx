"use client";

import type { Schemas } from "@dop/api-client";
import { FormError } from "@/components/form/form-parts";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { describeTerms, monthName } from "@/lib/billing-terms";
import { BillingTermsForm } from "./billing-terms-form";
import { useStaffBilling } from "./queries";

type Terms = Schemas["BillingTerms"];

function TermsLine({ terms }: { terms: Terms }) {
  return (
    <div className="space-y-1">
      <p className="text-sm">{describeTerms(terms)}.</p>
      <p className="text-muted-foreground text-xs">
        Stripe price <code>{terms.priceId}</code>
        {terms.savedBy && ` · saved by ${terms.savedBy}`}
        {terms.savedAt && ` on ${new Date(terms.savedAt).toLocaleDateString()}`}
      </p>
    </div>
  );
}

function Current({ view }: { view: Schemas["StaffBilling"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{monthName(view.thisMonth)}</h2>
        </CardTitle>
        <CardDescription>
          {view.current?.startsMonth
            ? `Saved terms, in force since ${monthName(view.current.startsMonth)}.`
            : "The install's defaults from its settings (env)."}
          {view.livemode ? " Live mode." : " Test mode."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {view.current ? (
          <TermsLine terms={view.current} />
        ) : (
          <p className="text-muted-foreground text-sm">
            No terms yet: nobody is billed. Save some below to start.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function History({ view }: { view: Schemas["StaffBilling"] }) {
  if (view.saved.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Saved terms</h2>
        </CardTitle>
        <CardDescription>
          Newest first. Each month is billed on the latest terms started by
          then.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {view.saved.map((terms) => (
            <li
              key={`${terms.savedAt}-${terms.startsMonth}`}
              className="flex flex-wrap items-start justify-between gap-3 py-3"
            >
              <TermsLine terms={terms} />
              {terms.startsMonth && (
                <Badge
                  variant={
                    terms.startsMonth > view.thisMonth ? "default" : "secondary"
                  }
                >
                  {terms.startsMonth > view.thisMonth ? "From" : "Since"}{" "}
                  {monthName(terms.startsMonth)}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Day One Partner staff set what every workspace pays, from a month on. */
export function BillingTermsPanel() {
  const { data: view, isPending, error } = useStaffBilling();
  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (!view) return <FormError error={error} />;
  return (
    <div className="flex flex-col gap-6">
      <Current view={view} />
      {view.enabled ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Change the terms</h2>
            </CardTitle>
            <CardDescription>
              Everyone is on the same terms. A percentage plan's limit, rate or
              what counts can change from this month.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BillingTermsForm
              thisMonth={view.thisMonth}
              current={view.current}
            />
          </CardContent>
        </Card>
      ) : (
        <FormError error="Billing is off: set BILLING_WEBHOOK_SECRET on the API first, so subscriptions can be followed." />
      )}
      <History view={view} />
    </div>
  );
}
