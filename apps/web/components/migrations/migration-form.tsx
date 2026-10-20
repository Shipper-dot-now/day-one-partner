"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { ExportFile } from "./export-file";
import { MigrationPreview } from "./preview";
import { useMigrationPreview } from "./queries";
import { MigrationSettingsFields } from "./settings-fields";
import { initialValues, migrationFormSchema } from "./values";

export function MigrationForm({
  workspaceId,
  programs,
}: {
  workspaceId: string;
  programs: Schemas["Program"][];
}) {
  const preview = useMigrationPreview(workspaceId);
  const [defaults] = useState(() => ({
    ...initialValues,
    programId: programs[0]?.id ?? "",
    cutoverAt: new Date().toISOString(),
  }));
  const form = useAppForm({
    defaultValues: defaults,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: migrationFormSchema },
    onSubmit: ({ value }) => submitWith(preview, value),
  });
  return (
    <form.AppForm>
      <form.Form className="max-w-3xl space-y-5">
        <p className="text-muted-foreground text-sm">
          Upload CSV or JSON exports from your old platform. Preview checks
          every row before anything is saved. Use up to 500 rows per file;
          larger migrations can use successive batches.
        </p>
        <MigrationSettingsFields form={form} programs={programs} />
        <form.AppField name="promoters">
          {() => <ExportFile label="Promoters export" />}
        </form.AppField>
        <form.AppField name="customers">
          {() => <ExportFile label="Referred customers export" />}
        </form.AppField>
        <form.AppField name="balances">
          {() => <ExportFile label="Final unpaid balances export" />}
        </form.AppField>
        <form.AppField name="mapping">
          {(field) => (
            <field.TextField
              label="Column mapping (JSON, optional)"
              description={
                'Example: {"promoters":{"codes":"my_referral_code"}}. Amounts must already be integer minor units.'
              }
            />
          )}
        </form.AppField>
        <FormError error={preview.error} />
        <form.SubmitButton pendingLabel="Checking records…">
          Preview import
        </form.SubmitButton>
        <form.Subscribe selector={(state) => state.values}>
          {(values) =>
            preview.data && preview.data.snapshot === JSON.stringify(values) ? (
              <MigrationPreview
                key={preview.data.summary.fingerprint}
                workspaceId={workspaceId}
                plan={preview.data}
              />
            ) : null
          }
        </form.Subscribe>
      </form.Form>
    </form.AppForm>
  );
}
