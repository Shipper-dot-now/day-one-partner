"use client";

import { COUNTRIES, isBlockedCountry } from "@dop/core";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  COUNTRY_UNAVAILABLE,
  isCountryUnavailable,
  useAddCard,
  useBilling,
} from "./queries";

const names = new Intl.DisplayNames(["en"], { type: "region" });
const options = COUNTRIES.map((code) => ({
  code,
  name: names.of(code) ?? code,
})).sort((a, b) => a.name.localeCompare(b.name, "en"));

/**
 * The billing country, starting on the one the owner is in, and the button
 * to Stripe Checkout. The API decides whether we can bill it.
 */
export function AddCard({
  workspaceId,
  returnTo,
  label = "Add card",
}: {
  workspaceId: string;
  returnTo: "billing" | "workspace" | "migrations";
  label?: string;
}) {
  const id = useId();
  const here = useBilling(workspaceId).data?.visitorCountry ?? "";
  const [chosen, setChosen] = useState<string | null>(null);
  const country = chosen ?? here;
  const addCard = useAddCard(workspaceId, returnTo);
  const unavailable =
    isBlockedCountry(country) || isCountryUnavailable(addCard.error);
  return (
    <div className="w-full space-y-4">
      <div className="space-y-2">
        <Label htmlFor={id}>Billing country</Label>
        <NativeSelect
          id={id}
          className="w-full max-w-xs"
          value={country}
          aria-invalid={unavailable}
          aria-describedby={unavailable ? `${id}-problem` : undefined}
          onChange={(event) => {
            addCard.reset();
            setChosen(event.target.value);
          }}
        >
          <NativeSelectOption value="" disabled>
            Choose a country
          </NativeSelectOption>
          {options.map(({ code, name }) => (
            <NativeSelectOption key={code} value={code}>
              {name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {unavailable && (
          <p
            id={`${id}-problem`}
            role="alert"
            className="text-pretty text-destructive text-sm"
          >
            {COUNTRY_UNAVAILABLE}
          </p>
        )}
      </div>
      <Button
        disabled={!country || unavailable || addCard.isPending}
        onClick={() => addCard.mutate(country)}
      >
        {addCard.isPending ? "Opening Stripe…" : label}
      </Button>
    </div>
  );
}
