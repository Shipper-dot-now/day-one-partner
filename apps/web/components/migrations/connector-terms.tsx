"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { useConnectorTerms } from "./connector-queries";

const schema = z.object({ attribution: z.enum(["first_click", "last_click"]) });
export function ConnectorTermsForm({
  workspaceId,
  connectorId,
  program,
}: {
  workspaceId: string;
  connectorId: string;
  program: Schemas["MigrationConnectorStatus"]["programs"][number];
}) {
  const mutation = useConnectorTerms(workspaceId, connectorId);
  const form = useAppForm({
    defaultValues: { attribution: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) =>
      submitWith(mutation, {
        sourceProgramId: program.id,
        attribution: schema.parse(value).attribution,
        confirmMatchingTerms: true,
      }),
  });
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="text-sm font-medium">
        One setting to confirm for {program.name}
      </h3>
      <p className="text-sm text-muted-foreground">
        We copied its commission, duration and hold period. The API leaves out
        click attribution. Check this setting in your source account.
      </p>
      <form.AppForm>
        <form.Form className="space-y-3">
          <form.AppField name="attribution">
            {(field) => (
              <field.SelectField
                label="Source click attribution"
                options={[
                  { value: "", label: "Choose the source setting" },
                  { value: "first_click", label: "First click" },
                  { value: "last_click", label: "Last click" },
                ]}
              />
            )}
          </form.AppField>
          <FormError error={mutation.error} />
          <Button type="submit" variant="outline" disabled={mutation.isPending}>
            Confirm setting
          </Button>
        </form.Form>
      </form.AppForm>
    </section>
  );
}
