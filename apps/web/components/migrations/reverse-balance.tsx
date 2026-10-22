"use client";
import { dataOrThrow } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { api } from "@/lib/api";

const schema = z.object({
  reason: z.string().trim().min(1, "Enter a correction reason.").max(500),
});
export function ReverseBalance({
  workspaceId,
  recordId,
}: {
  workspaceId: string;
  recordId: string;
}) {
  const queryClient = useQueryClient();
  const reverse = useMutation({
    mutationFn: (body: z.infer<typeof schema>) =>
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/migrations/balances/{recordId}/reverse",
          { params: { path: { workspaceId, recordId } }, body },
        ),
      ),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const form = useAppForm({
    defaultValues: { reason: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(reverse, value),
  });
  return (
    <form.AppForm>
      <form.Form className="mt-3 space-y-3">
        <form.AppField name="reason">
          {(field) => <field.TextField label="Correction reason" />}
        </form.AppField>
        <FormError error={reverse.error} />
        <form.SubmitButton
          pendingLabel="Recording correction…"
          variant="outline"
        >
          Reverse this opening balance
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
