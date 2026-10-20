"use client";
import type { Schemas } from "@dop/api-client";
import { withForm } from "@/components/form/use-app-form";
import { initialValues, sourceOptions } from "./values";
export const MigrationSettingsFields = withForm({
  defaultValues: initialValues,
  props: { programs: [] as Schemas["Program"][] },
  render: function Settings({ form, programs }) {
    return (
      <>
        <form.AppField name="source">
          {(field) => (
            <field.SelectField label="Switching from" options={sourceOptions} />
          )}
        </form.AppField>
        <form.AppField name="sourceAccount">
          {(field) => (
            <field.TextField
              label="Source account ID"
              description="Use the same ID for every batch and retry from this account."
            />
          )}
        </form.AppField>
        <form.AppField name="programId">
          {(field) => (
            <field.SelectField
              label="Destination program"
              options={programs.map((program) => ({
                value: program.id,
                label: program.name,
              }))}
            />
          )}
        </form.AppField>
        <form.AppField name="mode">
          {(field) => (
            <field.SelectField
              label="Stripe mode"
              options={[
                { value: "test", label: "Test" },
                { value: "live", label: "Live" },
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="cutoverAt">
          {(field) => (
            <field.TextField
              label="Cutover time (ISO 8601, with timezone)"
              description="Use one fixed instant for all batches. Payments up to this instant stay with your old platform."
            />
          )}
        </form.AppField>
      </>
    );
  },
});
