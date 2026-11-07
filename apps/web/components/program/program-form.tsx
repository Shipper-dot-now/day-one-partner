"use client";

import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { api } from "@/lib/api";
import { CommissionFields } from "./commission-fields";
import { commissionFieldNames } from "./commission-values";
import {
  emptyProgram,
  type ProgramFormValues,
  programFormSchema,
  programFormValues,
  programRequest,
} from "./program-form-values";
import { ProgramBasics, TrackingSection } from "./program-sections";
import { programKeys } from "./queries";
import { TiersSection } from "./tiers-section";

function saveProgram(
  workspaceId: string,
  program: Schemas["Program"] | undefined,
  values: ProgramFormValues,
) {
  const body = programRequest(values);
  if (!program) {
    return dataOrThrow(
      api.POST("/v1/workspaces/{workspaceId}/programs", {
        params: { path: { workspaceId } },
        body,
      }),
    );
  }
  return dataOrThrow(
    api.PATCH("/v1/workspaces/{workspaceId}/programs/{programId}", {
      params: { path: { workspaceId, programId: program.id } },
      body,
    }),
  );
}

function saveError(error: Error | null): string | null {
  if (!error) return null;
  if (error instanceof ApiError && error.status === 409) {
    return "Another program already uses that sign-up address. Try another.";
  }
  return "Couldn't save the program. Check the details and try again.";
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/**
 * Creates a program, or edits it when one is given. `onSaved` gets the
 * saved program once the programs list is refreshed; `onCancel` adds a
 * Cancel button.
 */
export function ProgramForm({
  workspaceId,
  program,
  onSaved,
  onCancel,
}: {
  workspaceId: string;
  program?: Schemas["Program"];
  onSaved?: (program: Schemas["Program"]) => void;
  onCancel?: () => void;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (values: ProgramFormValues) =>
      saveProgram(workspaceId, program, values),
    onSuccess: async (saved) => {
      toast.success(program ? "Program saved" : "Program created");
      await queryClient.invalidateQueries({
        queryKey: programKeys.programs(workspaceId),
      });
      onSaved?.(saved);
    },
  });
  const form = useAppForm({
    defaultValues: program ? programFormValues(program) : emptyProgram,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: programFormSchema },
    onSubmit: ({ value }) => submitWith(save, value),
  });

  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-6">
        <FormError error={saveError(save.error)} />
        <Section
          title="Program"
          description="Where affiliates apply, and where their links lead."
        >
          <ProgramBasics form={form} suggestSlug={!program} />
        </Section>
        <Section
          title="Commission"
          description="What affiliates earn on the payments of customers they refer."
        >
          <div className="flex flex-col gap-6">
            <CommissionFields form={form} fields={commissionFieldNames} />
            <TiersSection form={form} />
          </div>
        </Section>
        <Section
          title="Tracking"
          description="How referrals are credited and when commissions become due."
        >
          <TrackingSection form={form} />
        </Section>
        <div className="flex gap-2">
          <form.SubmitButton pendingLabel="Saving…">
            {program ? "Save changes" : "Create program"}
          </form.SubmitButton>
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </form.Form>
    </form.AppForm>
  );
}
