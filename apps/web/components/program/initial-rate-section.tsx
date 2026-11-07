"use client";

import { withFieldGroup } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { emptyCommission } from "./commission-values";

const initialRates = [
  { value: "none", label: "Use the same rate for every payment" },
  { value: "payments", label: "Start with a different percentage" },
] as const;

export const InitialRateSection = withFieldGroup({
  defaultValues: emptyCommission,
  render: function InitialRate({ group }) {
    return (
      <FieldGroup>
        <group.AppField name="initialRate">
          {(field) => (
            <field.SelectField label="Initial rate" options={initialRates} />
          )}
        </group.AppField>
        <group.Subscribe selector={(state) => state.values.initialRate}>
          {(initialRate) =>
            initialRate === "payments" && (
              <>
                <group.AppField name="initialPercent">
                  {(field) => (
                    <field.TextField
                      label="Initial percentage"
                      inputMode="decimal"
                    />
                  )}
                </group.AppField>
                <group.AppField name="initialPayments">
                  {(field) => (
                    <field.TextField
                      label="Initial payments per customer"
                      inputMode="numeric"
                      description="Count successful payments, including refunded sales. This is a payment count, not a number of months. Initial rates require verified automatically captured card payment history."
                    />
                  )}
                </group.AppField>
              </>
            )
          }
        </group.Subscribe>
      </FieldGroup>
    );
  },
});
