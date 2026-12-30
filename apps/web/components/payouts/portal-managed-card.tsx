"use client";

import { ApiError, type Schemas } from "@dop/api-client";
import { useMemo, useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatLastDay } from "./managed-labels";
import { useManagedRecipient, useStartOnboarding } from "./managed-queries";
import { TaxForm } from "./tax-form";

type Recipient = Schemas["ManagedRecipient"];

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** The service's countries, named in the reader's language. */
function useCountryOptions(codes: string[]) {
  return useMemo(() => {
    const names = new Intl.DisplayNames(undefined, { type: "region" });
    return codes
      .map((code) => ({ value: code, label: names.of(code) ?? code }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [codes]);
}

const onboardingProblems: Record<string, string> = {
  country_not_supported: "We can't pay to that country yet.",
  country_fixed:
    "Your payout account is in another country. Contact support to change it.",
};

function BankAccount({ recipient }: { recipient: Recipient }) {
  const options = useCountryOptions(recipient.countries);
  const [country, setCountry] = useState(recipient.country ?? "");
  const start = useStartOnboarding();
  const error =
    start.error &&
    ((start.error instanceof ApiError &&
      onboardingProblems[start.error.message]) ||
      "Couldn't open the setup page. Try again.");
  if (recipient.status === "active")
    return <p className="text-sm">Your bank account is set up.</p>;
  return (
    <div className="space-y-3 text-sm">
      {recipient.requirements && (
        <p className="text-destructive">{recipient.requirements}</p>
      )}
      <FormError error={error} />
      {!recipient.country && (
        <label className="flex flex-col gap-1">
          <span className="font-medium">Country of your bank account</span>
          <select
            className="h-9 rounded-md border bg-transparent px-3"
            value={country}
            onChange={(event) => setCountry(event.target.value)}
          >
            <option value="">Choose a country</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button
        disabled={!country || start.isPending}
        onClick={() => start.mutate(country)}
      >
        {recipient.status === "none" ? "Set up bank payouts" : "Continue setup"}
      </Button>
    </div>
  );
}

function TaxFormPart({ recipient }: { recipient: Recipient }) {
  const [editing, setEditing] = useState(false);
  const options = useCountryOptions(recipient.countries);
  const form = recipient.taxForm;
  if (editing)
    return (
      <TaxForm
        country={recipient.country ?? "US"}
        countries={options}
        onDone={() => setEditing(false)}
      />
    );
  return (
    <div className="space-y-2 text-sm">
      {form ? (
        <p>
          {form.formType} signed by {form.legalName} on{" "}
          {date.format(new Date(form.signedAt))}
          {form.expiresAt && `, valid until ${formatLastDay(form.expiresAt)}`}.
        </p>
      ) : (
        <p className="text-muted-foreground">
          We need a W-9 (US persons) or W-8 (everyone else) before paying you.
        </p>
      )}
      <Button variant="outline" onClick={() => setEditing(true)}>
        {form ? "Replace tax form" : "Add tax form"}
      </Button>
    </div>
  );
}

/**
 * Managed payouts, the promoter's side: their bank account with the payout
 * service and their tax form. Shown only where the install offers them.
 */
export function PortalManagedCard() {
  const recipient = useManagedRecipient();
  const data = recipient.data;
  if (!data?.available) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Bank payouts</h2>
        </CardTitle>
        <CardDescription>
          Companies using Day 1 Partner managed payouts pay you straight to your
          bank account, in your currency. Set it up once for all of them.
        </CardDescription>
        <CardAction>
          <Badge variant={data.ready ? "default" : "secondary"}>
            {data.ready ? "Ready" : "Not set up"}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-2">
          <h3 className="font-medium">Bank account</h3>
          <BankAccount recipient={data} />
        </section>
        <section className="space-y-2">
          <h3 className="font-medium">Tax form</h3>
          <TaxFormPart recipient={data} />
        </section>
      </CardContent>
    </Card>
  );
}
