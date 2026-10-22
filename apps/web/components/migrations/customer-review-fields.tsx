"use client";
import { withForm } from "@/components/form/use-app-form";
import { customerReviewDefaults } from "./customer-review-values";

export const CustomerReviewFields = withForm({
  defaultValues: customerReviewDefaults,
  props: { options: [] as { value: string; label: string }[] },
  render: function Fields({ form, options }) {
    return (
      <div className="space-y-4">
        <form.AppField name="affiliateId">
          {(field) => (
            <field.SelectField
              label="Original referrer in this program"
              options={[{ value: "", label: "Choose a referrer" }, ...options]}
            />
          )}
        </form.AppField>
        <form.AppField name="stripeCustomerId">
          {(field) => (
            <field.TextField
              label="Verified Stripe customer ID"
              placeholder="cus_…"
            />
          )}
        </form.AppField>
        <form.AppField name="billingEvidence">
          {(field) => (
            <field.TextareaField
              label="Billing match evidence"
              description="Reference your application UID crosswalk, Stripe metadata or source invoice. Email alone does not prove billing identity."
            />
          )}
        </form.AppField>
        <form.AppField name="knowledge">
          {(field) => (
            <field.SelectField
              label="Previous commission history"
              options={[
                { value: "unknown", label: "Unknown" },
                { value: "known", label: "Verified from source records" },
              ]}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.knowledge}>
          {(knowledge) =>
            knowledge === "known" && (
              <>
                <form.AppField name="commissionedPayments">
                  {(field) => (
                    <field.TextField
                      label="Previously commissioned payments"
                      inputMode="numeric"
                    />
                  )}
                </form.AppField>
                <form.AppField name="firstPaidAt">
                  {(field) => (
                    <field.TextField
                      label="First payment that earned commission"
                      type="datetime-local"
                      description="Leave empty for a verified count of zero. Uses your local timezone."
                    />
                  )}
                </form.AppField>
                <form.AppField name="historyEvidence">
                  {(field) => (
                    <field.TextareaField
                      label="Commission history evidence"
                      description="Use qualifying payment records from the source platform. Conversion date and total invoice count do not establish commission history."
                    />
                  )}
                </form.AppField>
              </>
            )
          }
        </form.Subscribe>
        <form.Field name="confirmed">
          {(field) => (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.checked)}
              />
              <span>
                I verified the original referrer, source campaign and
                destination reward terms, including any differences.
              </span>
            </label>
          )}
        </form.Field>
      </div>
    );
  },
});
