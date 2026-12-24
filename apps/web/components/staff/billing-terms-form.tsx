"use client";

import { ApiError, type Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { monthName, monthsFrom } from "@/lib/billing-terms";
import { useSaveBillingTerms } from "./queries";

const models = [
  { value: "flat", label: "Flat monthly price, every month once subscribed" },
  { value: "percentage", label: "Percentage of usage above the limit" },
  { value: "monthly_fee", label: "Fixed fee for each month over the limit" },
] as const;
const bases = [
  {
    value: "affiliate_revenue",
    label: "Referred revenue (what affiliates brought in)",
  },
  { value: "total_revenue", label: "All of the company's Stripe revenue" },
  { value: "mrr", label: "MRR, from the company's Stripe subscriptions" },
] as const;

const Terms = z
  .object({
    startsMonth: z.string().regex(/^\d{4}-\d{2}$/),
    model: z.enum(["flat", "percentage", "monthly_fee"]),
    freeUpToUsd: z
      .string()
      .trim()
      .regex(/^\d{1,9}(\.\d{1,2})?$/, "Dollars, like 10000 or 7500.50"),
    ratePercent: z.string().trim(),
    monthlyFeeUsd: z.string().trim(),
    basis: z.enum(["affiliate_revenue", "total_revenue", "mrr"]),
    priceId: z
      .string()
      .trim()
      .regex(/^price_\w+$/, "A Stripe price id, starting price_"),
  })
  .superRefine((value, ctx) => {
    if (
      value.model === "percentage" &&
      !/^\d{1,3}(\.\d{1,2})?$/.test(value.ratePercent)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["ratePercent"],
        message: "A percentage, like 1 or 1.5",
      });
    }
    if (
      value.model === "monthly_fee" &&
      !/^\d{1,7}(\.\d{1,2})?$/.test(value.monthlyFeeUsd)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["monthlyFeeUsd"],
        message: "Dollars, like 49",
      });
    }
  });
type TermsValues = z.input<typeof Terms>;

function requestOf(value: TermsValues): Schemas["SaveBillingTerms"] {
  const parsed = Terms.parse(value);
  return {
    ...parsed,
    ratePercent: parsed.model === "percentage" ? parsed.ratePercent : null,
    monthlyFeeUsd: parsed.model === "monthly_fee" ? parsed.monthlyFeeUsd : null,
  };
}

/** The server's plain-language reason, when the terms broke a rule. */
const reasonOf = (error: Error | null) =>
  error instanceof ApiError && error.problems[0] ? error.problems[0] : error;

/** Schedules new terms from a month on; the form starts from the current ones. */
export function BillingTermsForm({
  thisMonth,
  current,
}: {
  thisMonth: string;
  current: Schemas["BillingTerms"] | null;
}) {
  const save = useSaveBillingTerms();
  const defaults: TermsValues = {
    startsMonth: thisMonth,
    model: current?.model ?? "flat",
    freeUpToUsd: current
      ? String(Number(current.freeUpTo.amount) / 100)
      : "10000",
    ratePercent: current?.ratePercent ?? "1",
    monthlyFeeUsd: current?.monthlyFee
      ? String(Number(current.monthlyFee.amount) / 100)
      : "49",
    basis: current?.basis ?? "affiliate_revenue",
    priceId: current?.priceId ?? "",
  };
  const form = useAppForm({
    defaultValues: defaults,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: Terms },
    onSubmit: ({ value }) => submitWith(save, requestOf(value)),
  });
  const months = monthsFrom(thisMonth).map((month) => ({
    value: month,
    label:
      month === thisMonth
        ? `${monthName(month)} (this month)`
        : monthName(month),
  }));
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <FormError error={reasonOf(save.error)} />
        <form.AppField name="startsMonth">
          {(field) => (
            <field.SelectField
              label="Starts"
              description="Past months are never re-billed. Switching to another kind of plan starts next month at the earliest."
              options={months}
            />
          )}
        </form.AppField>
        <form.AppField name="model">
          {(field) => (
            <field.SelectField label="How we charge" options={models} />
          )}
        </form.AppField>
        <form.AppField name="freeUpToUsd">
          {(field) => (
            <field.TextField
              label="Free up to (US dollars a month)"
              inputMode="decimal"
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.model}>
          {(model) => (
            <>
              {model === "percentage" && (
                <form.AppField name="ratePercent">
                  {(field) => (
                    <field.TextField
                      label="Percentage of usage above the limit"
                      description="1.5 means $15 for every $1,000 over."
                      inputMode="decimal"
                    />
                  )}
                </form.AppField>
              )}
              {model === "monthly_fee" && (
                <form.AppField name="monthlyFeeUsd">
                  {(field) => (
                    <field.TextField
                      label="Fee for each month over the limit (US dollars)"
                      description="A month under the limit costs nothing."
                      inputMode="decimal"
                    />
                  )}
                </form.AppField>
              )}
            </>
          )}
        </form.Subscribe>
        <form.AppField name="basis">
          {(field) => (
            <field.SelectField
              label="What counts as usage"
              description="MRR needs a fixed fee: a month is charged when the one before closed over the limit."
              options={bases}
            />
          )}
        </form.AppField>
        <form.AppField name="priceId">
          {(field) => (
            <field.TextField
              label="Stripe price id"
              description="A monthly USD price in our Stripe account; $0 for percentage and fixed-fee plans. Subscribers move to it at their next renewal."
              placeholder="price_…"
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Saving…">Save terms</form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
