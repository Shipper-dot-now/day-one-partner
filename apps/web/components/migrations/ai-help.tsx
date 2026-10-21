"use client";
import { dataOrThrow } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { api } from "@/lib/api";
import { AiMappingFields, aiInitialValues } from "./ai-fields";

const schema = z
  .object({
    provider: z.enum(["anthropic", "openai", "openrouter"]),
    apiKey: z.string().min(1),
    model: z.string().min(1).max(200),
    kind: z.enum(["promoters", "customers", "balances"]),
    headers: z.string().min(1),
  })
  .refine(
    ({ provider, model }) =>
      model === model.trim() &&
      (provider === "openrouter"
        ? /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+$/
        : /^[a-zA-Z0-9._-]{1,100}$/
      ).test(model),
    { path: ["model"], message: "Use a model ID for the selected provider." },
  );
export function MigrationAiHelp({ workspaceId }: { workspaceId: string }) {
  const [suggestion, setSuggestion] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const mapping = useMutation({
    gcTime: 0,
    mutationFn: (value: z.infer<typeof schema>) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/migrations/mapping", {
          params: { path: { workspaceId } },
          body: {
            ...value,
            headers: value.headers
              .split("|")
              .map((header) => header.trim())
              .filter(Boolean),
          },
        }),
      ),
    onSuccess: (result, values) =>
      setSuggestion(JSON.stringify({ [values.kind]: result.mapping })),
    onError: () =>
      setFailure(
        "Could not suggest a mapping. Check your provider key and model, or map columns manually.",
      ),
  });
  const form = useAppForm({
    defaultValues: aiInitialValues,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: async ({ value, formApi }) => {
      setFailure(null);
      setSuggestion("");
      await submitWith(mapping, value);
      formApi.resetField("apiKey");
      mapping.reset();
    },
  });
  return (
    <details className="mb-6 max-w-3xl rounded-xl border p-5">
      <summary className="cursor-pointer font-medium">
        Need help matching columns?
      </summary>
      <p className="my-4 text-muted-foreground text-sm">
        Use your company's Anthropic, OpenAI or OpenRouter key to suggest a
        mapping. Only the column names below go to the selected service.
        OpenRouter forwards them to a model provider. Your key is used for this
        request and is not saved. Review the suggestion before copying it into
        Column mapping.
      </p>
      <form.AppForm>
        <form.Form className="space-y-4">
          <AiMappingFields form={form} />
          <FormError error={failure} />
          <form.SubmitButton pendingLabel="Matching columns…">
            Suggest mapping
          </form.SubmitButton>
          {suggestion && (
            <pre className="overflow-auto whitespace-pre-wrap text-sm">
              {suggestion}
            </pre>
          )}
        </form.Form>
      </form.AppForm>
    </details>
  );
}
