"use client";
import { withForm } from "@/components/form/use-app-form";
import type { ExportInfo, ExportKind } from "./ai-options";
import { ExportFile } from "./export-file";
import { initialValues } from "./values";

const uploads = [
  {
    kind: "promoters",
    label: "Affiliates export",
    description: "Affiliate profiles, existing codes and links.",
  },
  {
    kind: "customers",
    label: "Referred customers export",
    description:
      "Native customer or referral records, including leads without Stripe IDs.",
  },
  {
    kind: "balances",
    label: "Final unpaid balances export",
    description: "Verified amounts due now, in integer minor units.",
  },
] as const;
export const MigrationUploads = withForm({
  defaultValues: initialValues,
  props: {
    workspaceId: "",
    onLoaded: (_kind: ExportKind, _info: ExportInfo | null) => {},
    onBusy: (_kind: ExportKind, _busy: boolean) => {},
  },
  render: function Uploads({ form, workspaceId, onLoaded, onBusy }) {
    return (
      <section className="space-y-4" aria-label="Export files">
        <div>
          <h2 className="font-semibold">2. Add your exports</h2>
          <p className="text-muted-foreground text-sm">
            Drag a file into its box, or browse your computer. Add the export
            types you have ready.
          </p>
        </div>
        <form.Subscribe selector={(state) => state.values.source}>
          {(source) => (
            <div className="space-y-6">
              {uploads.map((item) => (
                <form.AppField key={item.kind} name={item.kind}>
                  {() => (
                    <ExportFile
                      key={`${source}:${item.kind}`}
                      {...item}
                      workspaceId={workspaceId}
                      source={source}
                      onLoaded={(info) => onLoaded(item.kind, info)}
                      onBusy={(busy) => onBusy(item.kind, busy)}
                    />
                  )}
                </form.AppField>
              ))}
            </div>
          )}
        </form.Subscribe>
      </section>
    );
  },
});
