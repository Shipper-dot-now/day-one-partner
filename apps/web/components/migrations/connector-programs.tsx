"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { describeCommission } from "@/lib/commission";
import { useConnectorProgram } from "./connector-queries";
import { programNeedsConfirmation } from "./connector-state";
import { ConnectorTermsForm } from "./connector-terms";

type Connector = Schemas["MigrationConnectorStatus"];
const mapping = z.object({
  destinationProgramId: z.uuid("Choose a program with matching terms."),
  confirmed: z.boolean().refine(Boolean, "Confirm the original terms match."),
});
export function ConnectorPrograms({
  workspaceId,
  connector,
  programs,
}: {
  workspaceId: string;
  connector: Connector;
  programs: Schemas["Program"][];
}) {
  const missing = connector.programs.filter(programNeedsConfirmation);
  if (!missing.length) return null;
  return (
    <div className="space-y-4">
      <h3 className="font-medium">Check these program terms</h3>
      <p className="text-sm text-muted-foreground">
        These rules need your confirmation before we can import. Compare the
        original source terms with an existing Day One Partner program.
      </p>
      {missing.map((program) => (
        <ProgramReview
          key={program.id}
          workspaceId={workspaceId}
          connectorId={connector.id}
          source={program}
          programs={programs}
        />
      ))}
    </div>
  );
}
function ProgramReview(props: {
  workspaceId: string;
  connectorId: string;
  source: Connector["programs"][number];
  programs: Schemas["Program"][];
}) {
  const { source, workspaceId, connectorId } = props;
  if (source.blockingReasons.length)
    return (
      <section className="space-y-3 rounded-lg border p-4">
        <h4 className="text-sm font-medium">{source.name}</h4>
        <p className="text-sm">
          This campaign cannot be switched with its current reward terms.
        </p>
        {source.blockingReasons.map((reason) => (
          <p key={reason} className="text-sm">
            {reason}
          </p>
        ))}
      </section>
    );
  if (source.rule?.attribution === null)
    return (
      <ConnectorTermsForm
        workspaceId={workspaceId}
        connectorId={connectorId}
        program={source}
      />
    );
  return <ProgramMapping {...props} />;
}
function ProgramMapping({
  workspaceId,
  connectorId,
  source,
  programs,
}: {
  workspaceId: string;
  connectorId: string;
  source: Connector["programs"][number];
  programs: Schemas["Program"][];
}) {
  const mutation = useConnectorProgram(workspaceId, connectorId);
  const form = useAppForm({
    defaultValues: { destinationProgramId: "", confirmed: false },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: mapping },
    onSubmit: ({ value }) =>
      submitWith(mutation, {
        sourceProgramId: source.id,
        destinationProgramId: value.destinationProgramId,
        confirmMatchingTerms: true,
      }),
  });
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h4 className="text-sm font-medium">{source.name}</h4>
      {source.issues.map((issue) => (
        <p key={issue} className="text-sm">
          {issue}
        </p>
      ))}
      {!programs.length ? (
        <p className="text-sm">
          Create a program with matching reward, duration, attribution and hold
          rules on the Programs page, then return here.
        </p>
      ) : (
        <form.AppForm>
          <form.Form className="space-y-3">
            <form.AppField name="destinationProgramId">
              {(field) => (
                <field.SelectField
                  label="Program with matching terms"
                  options={[
                    { value: "", label: "Choose a program" },
                    ...programs.map((program) => ({
                      value: program.id,
                      label: `${program.name}: ${describeCommission(program.commission)}`,
                    })),
                  ]}
                />
              )}
            </form.AppField>
            <form.Field name="confirmed">
              {(field) => (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) =>
                      field.handleChange(event.target.checked)
                    }
                  />
                  <span>
                    I checked the source program. Its reward, duration,
                    attribution, cookie and hold rules match this program.
                  </span>
                </label>
              )}
            </form.Field>
            <FormError error={mutation.error} />
            <form.Subscribe selector={(state) => state.values.confirmed}>
              {(confirmed) => (
                <Button
                  type="submit"
                  variant="outline"
                  disabled={!confirmed || mutation.isPending}
                >
                  Use matching program
                </Button>
              )}
            </form.Subscribe>
          </form.Form>
        </form.AppForm>
      )}
    </section>
  );
}
