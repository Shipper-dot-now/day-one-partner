"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { MigrationAiHelp } from "./ai-help";
import type { ExportKind, UploadedExports } from "./ai-options";
import { MigrationDraft, rememberMigrationSettings } from "./migration-draft";
import { MigrationUploads } from "./migration-uploads";
import { MigrationPreview } from "./preview";
import { useMigrationPreview } from "./queries";
import { MigrationSettingsFields } from "./settings-fields";
import {
  columnMappings,
  initialValues,
  type MigrationValues,
  migrationFormSchema,
} from "./values";
export function MigrationForm({
  workspaceId,
  programs,
}: {
  workspaceId: string;
  programs: Schemas["Program"][];
}) {
  const preview = useMigrationPreview(workspaceId);
  const [files, setFiles] = useState<UploadedExports>({});
  const [busy, setBusy] = useState<Partial<Record<ExportKind, boolean>>>({});
  const [defaults] = useState(() => ({
    ...initialValues,
    programId: programs[0]?.id ?? "",
    cutoverAt: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
  }));
  const form = useAppForm({
    defaultValues: defaults,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: migrationFormSchema },
    onSubmit: ({ value }) => submitWith(preview, value),
    listeners: {
      onChange: ({ fieldApi, formApi }) => {
        rememberMigrationSettings(workspaceId, formApi.state.values);
        if (fieldApi.name !== "source") return;
        for (const kind of ["promoters", "customers", "balances"] as const)
          formApi.setFieldValue(kind, "");
        formApi.setFieldValue("mapping", "{}");
        setFiles({});
        setBusy({});
      },
    },
  });
  const restore = useCallback(
    (settings: Partial<MigrationValues>) => {
      const programId = programs.some((p) => p.id === settings.programId)
        ? settings.programId
        : defaults.programId;
      form.reset(
        {
          ...defaults,
          ...settings,
          programId: programId ?? defaults.programId,
        },
        { keepDefaultValues: true },
      );
    },
    [form, programs, defaults],
  );
  function apply(kind: ExportKind, mapping: Record<string, string>) {
    const value = mergedMapping(form.state.values.mapping, kind, mapping);
    if (value) form.setFieldValue("mapping", value);
  }
  return (
    <form.AppForm>
      <form.Form className="space-y-7">
        <section className="space-y-6 rounded-xl border bg-card p-5 md:p-7">
          <div>
            <h2 className="font-semibold">1. Choose where records belong</h2>
            <p className="text-muted-foreground text-sm">
              Use the same account label and cutover time for every batch.
              Settings are remembered in this browser.
            </p>
          </div>
          <MigrationSettingsFields form={form} programs={programs} />
        </section>
        <MigrationUploads
          form={form}
          workspaceId={workspaceId}
          onLoaded={(kind, info) =>
            setFiles((current) => {
              const next = { ...current };
              if (info) next[kind] = info;
              else delete next[kind];
              return next;
            })
          }
          onBusy={(kind, value) =>
            setBusy((current) => ({ ...current, [kind]: value }))
          }
        />
        <MigrationAiHelp
          workspaceId={workspaceId}
          exports={files}
          onApply={apply}
        />
        <details className="rounded-xl border p-5">
          <summary className="cursor-pointer text-sm font-medium">
            Column mapping (advanced)
          </summary>
          <form.AppField name="mapping">
            {(field) => (
              <field.TextareaField
                className="mt-4"
                label="Column mapping (JSON, optional)"
                description="AI suggestions appear here after you apply them. Amounts must already be integer minor units."
              />
            )}
          </form.AppField>
        </details>
        <section className="space-y-4">
          <h2 className="font-semibold">3. Preview and review</h2>
          <p className="text-muted-foreground text-sm">
            Checks every record before saving. Preview leaves your workspace
            unchanged.
          </p>
          <FormError error={preview.error} />
          <Button
            type="submit"
            disabled={Object.values(busy).some(Boolean) || preview.isPending}
          >
            {preview.isPending ? "Checking records…" : "Preview import"}
          </Button>
          <form.Subscribe selector={(state) => state.values}>
            {(values) => (
              <>
                <MigrationDraft workspaceId={workspaceId} restore={restore} />
                {preview.data &&
                  preview.data.snapshot === JSON.stringify(values) && (
                    <MigrationPreview
                      key={preview.data.summary.fingerprint}
                      workspaceId={workspaceId}
                      plan={preview.data}
                    />
                  )}
              </>
            )}
          </form.Subscribe>
        </section>
      </form.Form>
    </form.AppForm>
  );
}

function mergedMapping(
  value: string,
  kind: ExportKind,
  mapping: Record<string, string>,
) {
  try {
    const current = columnMappings.parse(JSON.parse(value || "{}"));
    return JSON.stringify({ ...current, [kind]: mapping }, null, 2);
  } catch {
    toast.error(
      "Fix the existing JSON column mapping before applying this suggestion.",
    );
    return null;
  }
}
