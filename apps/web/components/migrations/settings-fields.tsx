"use client";
import type { Schemas } from "@dop/api-client";
import { withForm } from "@/components/form/use-app-form";
import { CutoverField } from "./cutover-field";
import { initialValues, sourceOptions } from "./values";
export const MigrationSettingsFields = withForm({
  defaultValues: initialValues,
  props: { programs: [] as Schemas["Program"][] },
  render: function Settings({ form, programs }) {
    return (
      <div className="space-y-6">
        <form.AppField name="source">
          {(field) => (
            <field.SelectField label="Switching from" options={sourceOptions} />
          )}
        </form.AppField>
        <form.AppField name="sourceAccount">
          {(field) => (
            <field.TextField
              label="Import account label (optional)"
              placeholder="primary"
              description="Choose a name, such as acme. No vendor ID or API key needed. Blank uses primary; reuse the label for every batch."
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
        <form.AppField name="cutoverAt">{() => <CutoverField />}</form.AppField>
      </div>
    );
  },
});
