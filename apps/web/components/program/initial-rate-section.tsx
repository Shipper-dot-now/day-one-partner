"use client";

import { withForm } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { emptyProgram } from "./program-form-values";

const initialRates = [
  { value: "none", label: "Use the same rate for every payment" },
  { value: "payments", label: "Start with a different percentage" },
] as const;

export const InitialRateSection = withForm({
  defaultValues: emptyProgram,
  render: function InitialRate({ form }) {
    return (
      <FieldGroup>
        <form.AppField name="initialRate">
          {(field) => (
            <field.SelectField label="Initial rate" options={initialRates} />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.initialRate}>
          {(initialRate) =>
            initialRate === "payments" && (
              <>
                <form.AppField name="initialPercent">
                  {(field) => (
                    <field.TextField
                      label="Initial percentage"
                      inputMode="decimal"
                    />
                  )}
                </form.AppField>
                <form.AppField name="initialPayments">
                  {(field) => (
                    <field.TextField
                      label="Initial payments per customer"
                      inputMode="numeric"
                      description="Count successful payments, including refunded sales. This is a payment count, not a number of months. Initial rates require verified automatically captured card payment history."
                    />
                  )}
                </form.AppField>
              </>
            )
          }
        </form.Subscribe>
      </FieldGroup>
    );
  },
});
