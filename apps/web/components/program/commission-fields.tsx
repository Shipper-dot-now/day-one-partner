"use client";

import { withFieldGroup } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { commissionFieldNames, emptyCommission } from "./commission-values";
import { InitialRateSection } from "./initial-rate-section";

const rewardTypes = [
  { value: "percentage", label: "A percentage of each payment" },
  { value: "flat", label: "A fixed amount" },
] as const;

const durations = [
  { value: "months", label: "For a number of months" },
  { value: "once", label: "Only the first payment" },
  { value: "lifetime", label: "For as long as the customer pays" },
] as const;

/**
 * What an affiliate earns, and for how long: a program's rule, or one
 * affiliate's custom rate. Pass `fields={commissionFieldNames}`.
 */
export const CommissionFields = withFieldGroup({
  defaultValues: emptyCommission,
  render: function Commission({ group }) {
    return (
      <FieldGroup>
        <group.AppField name="rewardType">
          {(field) => (
            <field.SelectField label="Affiliates earn" options={rewardTypes} />
          )}
        </group.AppField>
        <group.Subscribe selector={(state) => state.values.rewardType}>
          {(rewardType) =>
            rewardType === "percentage" ? (
              <group.AppField name="percent">
                {(field) => (
                  <field.TextField label="Percentage" inputMode="decimal" />
                )}
              </group.AppField>
            ) : (
              <div className="grid grid-cols-[1fr_7rem] gap-3">
                <group.AppField name="flatAmount">
                  {(field) => (
                    <field.TextField label="Amount" inputMode="decimal" />
                  )}
                </group.AppField>
                <group.AppField name="currency">
                  {(field) => (
                    <field.TextField label="Currency" maxLength={3} />
                  )}
                </group.AppField>
              </div>
            )
          }
        </group.Subscribe>
        <InitialRateSection form={group} fields={commissionFieldNames} />
        <group.AppField name="duration">
          {(field) => <field.SelectField label="Paid" options={durations} />}
        </group.AppField>
        <group.Subscribe selector={(state) => state.values.duration}>
          {(duration) =>
            duration === "months" && (
              <group.AppField name="months">
                {(field) => (
                  <field.TextField label="Months" inputMode="numeric" />
                )}
              </group.AppField>
            )
          }
        </group.Subscribe>
      </FieldGroup>
    );
  },
});
