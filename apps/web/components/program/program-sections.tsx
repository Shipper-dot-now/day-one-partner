"use client";

import { slugify } from "@dop/core";
import { withForm } from "@/components/form/use-app-form";
import { FieldGroup } from "@/components/ui/field";
import { emptyProgram } from "./program-form-values";

const approvals = [
  { value: "manual", label: "I approve each affiliate" },
  { value: "auto", label: "Approve everyone automatically" },
] as const;

const commissionEmails = [
  { value: "on", label: "Email them when they earn" },
  { value: "off", label: "Don't email them" },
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
