"use client";

import { Plus, X } from "lucide-react";
import { withForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { emptyProgram } from "./program-form-values";
import { MAX_TIERS, nextTier } from "./tier-values";

/**
 * Optional performance tiers for percentage commissions: rows of "from N
 * paying customers, X%". Hidden (and not sent) for a fixed amount.
 */
export const TiersSection = withForm({
  defaultValues: emptyProgram,
  render: function Tiers({ form }) {
    return (
      <form.Subscribe selector={(state) => state.values.rewardType}>
        {(rewardType) =>
          rewardType === "percentage" && (
            <form.Field name="tiers" mode="array">
              {(field) => (
                <FieldSet>
                  <FieldLegend variant="label">
                    Performance tiers (optional)
                  </FieldLegend>
                  <FieldDescription>
                    Pay a different percentage once an affiliate has brought
                    enough paying customers: referred customers with a
                    commission you didn&apos;t reject, plus imported customers
                    who paid. An initial rate still applies to each
                    customer&apos;s first payments, and a custom rate replaces
                    the tiers.
                  </FieldDescription>
                  {field.state.value.map((_, index) => (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: the form addresses rows by index
                      key={index}
                      className="grid grid-cols-[1fr_1fr_auto] items-end gap-3"
                    >
                      <form.AppField name={`tiers[${index}].customers`}>
                        {(row) => (
                          <row.TextField
                            label={`Tier ${index + 1}: from paying customers`}
                            inputMode="numeric"
                          />
                        )}
                      </form.AppField>
                      <form.AppField name={`tiers[${index}].percent`}>
                        {(row) => (
                          <row.TextField
                            label={`Tier ${index + 1}: rate (%)`}
                            inputMode="decimal"
                          />
                        )}
                      </form.AppField>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove tier ${index + 1}`}
                        onClick={() => field.removeValue(index)}
                      >
                        <X />
                      </Button>
                    </div>
                  ))}
                  {field.state.value.length < MAX_TIERS && (
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          field.pushValue(nextTier(field.state.value))
                        }
                      >
                        <Plus />
                        Add tier
                      </Button>
                    </div>
                  )}
                </FieldSet>
              )}
            </form.Field>
          )
        }
      </form.Subscribe>
    );
  },
});
