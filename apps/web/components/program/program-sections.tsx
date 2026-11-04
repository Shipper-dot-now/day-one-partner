"use client";

import { slugify } from "@dop/core";
import { withForm } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { InitialRateSection } from "./initial-rate-section";
import { emptyProgram } from "./program-form-values";

const approvals = [
  { value: "manual", label: "I approve each affiliate" },
  { value: "auto", label: "Approve everyone automatically" },
] as const;

const commissionEmails = [
  { value: "on", label: "Email them when they earn" },
  { value: "off", label: "Don't email them" },
] as const;

const rewardTypes = [
  { value: "percentage", label: "A percentage of each payment" },
  { value: "flat", label: "A fixed amount" },
] as const;

const durations = [
  { value: "months", label: "For a number of months" },
  { value: "once", label: "Only the first payment" },
  { value: "lifetime", label: "For as long as the customer pays" },
] as const;

const attributions = [
  { value: "last_click", label: "The last affiliate they clicked" },
  { value: "first_click", label: "The first affiliate they clicked" },
] as const;

/** Name, sign-up address, website and approval. */
export const ProgramBasics = withForm({
  defaultValues: emptyProgram,
  props: { suggestSlug: false },
  render: function Basics({ form, suggestSlug }) {
    return (
      <FieldGroup>
        <form.AppField
          name="name"
          listeners={{
            onChange: ({ value }) => {
              if (suggestSlug && !form.getFieldMeta("slug")?.isTouched) {
                form.setFieldValue("slug", slugify(value, 40), {
                  dontUpdateMeta: true,
                });
              }
            },
          }}
        >
          {(field) => (
            <field.TextField label="Program name" placeholder="Acme Partners" />
          )}
        </form.AppField>
        <form.AppField name="slug">
          {(field) => (
            <field.TextField
              label="Sign-up page address"
              description="Affiliates apply at /join/ followed by this."
            />
          )}
        </form.AppField>
        <form.AppField name="websiteUrl">
          {(field) => (
            <field.TextField
              label="Your website"
              type="url"
              description="Affiliate links send visitors here, with ?via=their-code added."
            />
          )}
        </form.AppField>
        <form.AppField name="approval">
          {(field) => (
            <field.SelectField label="New affiliates" options={approvals} />
          )}
        </form.AppField>
        <form.AppField name="commissionEmails">
          {(field) => (
            <field.SelectField
              label="Commission emails"
              options={commissionEmails}
              description="Turn off while you try an import out. Commissions earned meanwhile aren't announced later."
            />
          )}
        </form.AppField>
      </FieldGroup>
    );
  },
});

/** What affiliates earn, and for how long. */
export const CommissionSection = withForm({
  defaultValues: emptyProgram,
  render: function Commission({ form }) {
    return (
      <FieldGroup>
        <form.AppField name="rewardType">
          {(field) => (
            <field.SelectField label="Affiliates earn" options={rewardTypes} />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.rewardType}>
          {(rewardType) =>
            rewardType === "percentage" ? (
              <form.AppField name="percent">
                {(field) => (
                  <field.TextField label="Percentage" inputMode="decimal" />
                )}
              </form.AppField>
            ) : (
              <div className="grid grid-cols-[1fr_7rem] gap-3">
                <form.AppField name="flatAmount">
                  {(field) => (
                    <field.TextField label="Amount" inputMode="decimal" />
                  )}
                </form.AppField>
                <form.AppField name="currency">
                  {(field) => (
                    <field.TextField label="Currency" maxLength={3} />
                  )}
                </form.AppField>
              </div>
            )
          }
        </form.Subscribe>
        <InitialRateSection form={form} />
        <form.AppField name="duration">
          {(field) => <field.SelectField label="Paid" options={durations} />}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.duration}>
          {(duration) =>
            duration === "months" && (
              <form.AppField name="months">
                {(field) => (
                  <field.TextField label="Months" inputMode="numeric" />
                )}
              </form.AppField>
            )
          }
        </form.Subscribe>
      </FieldGroup>
    );
  },
});

/** Cookie length, hold period and attribution. */
export const TrackingSection = withForm({
  defaultValues: emptyProgram,
  render: function Tracking({ form }) {
    return (
      <FieldGroup>
        <form.AppField name="attribution">
          {(field) => (
            <field.SelectField
              label="When two affiliates referred the same customer, credit"
              options={attributions}
            />
          )}
        </form.AppField>
        <div className="grid gap-3 sm:grid-cols-2">
          <form.AppField name="cookieDays">
            {(field) => (
              <field.TextField
                label="Remember clicks for (days)"
                inputMode="numeric"
              />
            )}
          </form.AppField>
          <form.AppField name="holdDays">
            {(field) => (
              <field.TextField
                label="Hold commissions for (days)"
                inputMode="numeric"
                description="Refunds in this window cancel the commission before it's due."
              />
            )}
          </form.AppField>
        </div>
        <form.AppField name="customerCouponId">
          {(field) => (
            <field.TextField
              label="Discount for referred customers (optional)"
              placeholder="Stripe coupon ID"
              description="Your checkout applies it when there's a referral. The Tracking page shows how."
            />
          )}
        </form.AppField>
      </FieldGroup>
    );
  },
});
