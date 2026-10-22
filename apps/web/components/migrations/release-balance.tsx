"use client";
import { dataOrThrow } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

const schema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, "Enter the reconciliation evidence.")
    .max(500),
  confirmPayable: z
    .boolean()
    .refine((value) => value, "Confirm this balance is payable."),
});
export function ReleaseBalance({
  workspaceId,
  recordId,
}: {
  workspaceId: string;
  recordId: string;
}) {
  const queries = useQueryClient();
  const release = useMutation({
    mutationFn: (body: z.infer<typeof schema>) =>
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/migrations/balances/{recordId}/release",
          {
            params: { path: { workspaceId, recordId } },
            body: { ...body, confirmPayable: true },
          },
        ),
      ),
    onSuccess: () => queries.invalidateQueries(),
  });
  const form = useAppForm({
    defaultValues: { reason: "", confirmPayable: false },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(release, value),
  });
  return (
    <form.AppForm>
      <form.Form className="mt-3 space-y-3">
        <form.AppField name="reason">
          {(field) => <field.TextField label="Reconciliation evidence" />}
        </form.AppField>
        <form.Field name="confirmPayable">
          {(field) => (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.checked)}
              />
              <span>
                I verified this amount is now due, has not been paid, and will
                not be paid by the old platform.
              </span>
            </label>
          )}
        </form.Field>
        <FormError error={release.error} />
        <form.Subscribe selector={(state) => state.values.confirmPayable}>
          {(confirmed) => (
            <Button
              type="submit"
              variant="outline"
              disabled={!confirmed || release.isPending}
            >
              {release.isPending
                ? "Releasing balance…"
                : "Release held balance"}
            </Button>
          )}
        </form.Subscribe>
      </form.Form>
    </form.AppForm>
  );
}
