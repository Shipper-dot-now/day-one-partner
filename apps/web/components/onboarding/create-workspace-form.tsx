"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { queryKeys } from "@/components/workspace/queries";
import { SWITCH_SOURCES, websiteFrom } from "@/lib/onboarding";
import { createWorkspace, type NewWorkspaceValues } from "./create-workspace";

const switchOptions = [
  { value: "none", label: "No, I'm starting fresh" },
  ...SWITCH_SOURCES.map(({ value, label }) => ({
    value,
    label: `Yes, ${label}`,
  })),
] as const;

const NewWorkspace = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your company's name.")
    .max(100, "Use at most 100 characters."),
  website: z
    .string()
    .refine(
      (value) => value.trim() === "" || websiteFrom(value) !== null,
      "Enter your website, like acme.com.",
    ),
  switching: z.enum(["none", ...SWITCH_SOURCES.map((s) => s.value)]),
});

type CreatedWorkspace = Awaited<ReturnType<typeof createWorkspace>>;

/**
 * Company name, website and current tool: everything else has a default.
 * By default it then opens the new workspace; `onCreated` replaces that,
 * as when an AI agent's sign-in carries on instead.
 */
export function CreateWorkspaceForm({
  onCreated,
}: {
  onCreated?: (created: CreatedWorkspace) => Promise<void> | void;
} = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (values: NewWorkspaceValues) => createWorkspace(values),
    onSuccess: async (created) => {
      if (created.programCreated === false) {
        toast.error(
          "Your workspace is ready, but we couldn't create your program. Set it up from the checklist.",
        );
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaces });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.workspaceCreation,
      });
      if (onCreated) await onCreated(created);
      else router.replace(created.next);
    },
    // Someone else may have just made this install's only workspace.
    onError: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.workspaceCreation }),
  });
  const form = useAppForm({
    defaultValues: {
      name: "",
      website: "",
      switching: "none",
    } as NewWorkspaceValues,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: NewWorkspace },
    onSubmit: ({ value }) => submitWith(create, value),
  });

  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-5">
        <FormError error={create.error} />
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label="Company name"
              placeholder="Acme Inc."
              autoFocus
              description="Your affiliates will see this name."
            />
          )}
        </form.AppField>
        <form.AppField name="website">
          {(field) => (
            <field.TextField
              label="Website (optional)"
              placeholder="acme.com"
              inputMode="url"
              autoComplete="url"
              description="Where affiliates send visitors. We'll create your program with it."
            />
          )}
        </form.AppField>
        <form.AppField name="switching">
          {(field) => (
            <field.SelectField
              label="Using another affiliate tool?"
              options={switchOptions}
              description="We'll bring your affiliates, their links and unpaid balances across."
            />
          )}
        </form.AppField>
        <form.SubmitButton size="lg" pendingLabel="Creating…">
          Create workspace
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
