"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import type { UploadedExports } from "./ai-options";
import { aiMapping, aiModels, useAiConnections } from "./ai-queries";
import {
  type AiValues,
  aiFormSchema,
  aiInitialValues,
  keySelection,
} from "./ai-values";

export function aiSnapshot(value: AiValues) {
  return JSON.stringify([
    value.provider,
    value.model,
    value.kind,
    value.headers,
    value.keySource,
  ]);
}
export type Suggestion = {
  mapping: Record<string, string>;
  snapshot: string;
  kind: AiValues["kind"];
};
export function useAiAssistant(options: {
  workspaceId: string;
  providers: Schemas["MigrationAiProviderStatus"][];
  exports: UploadedExports;
}) {
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [models, setModels] = useState<
    Schemas["MigrationAiModelList"]["models"]
  >([]);
  const [notice, setNotice] = useState<string | null>(null);
  const connections = useAiConnections(options.workspaceId);
  const mapping = useMutation({
    gcTime: 0,
    mutationFn: (input: {
      body: Schemas["MigrationMappingRequest"];
      snapshot: string;
    }) => aiMapping(options.workspaceId, input.body),
    onError: (error) => setNotice(error.message),
    onSuccess: (data, input) =>
      setSuggestion({
        mapping: data.mapping,
        snapshot: input.snapshot,
        kind: input.body.kind,
      }),
  });
  const catalogue = useMutation({
    gcTime: 0,
    mutationFn: (value: AiValues) =>
      aiModels(options.workspaceId, keySelection(value)),
  });
  const preferred = options.providers.find((p) => p.isDefault);
  const firstKind =
    Object.keys(options.exports).find(
      (kind) =>
        kind === "promoters" || kind === "customers" || kind === "balances",
    ) ?? "promoters";
  const defaults: AiValues = {
    ...aiInitialValues,
    provider: preferred?.provider ?? "anthropic",
    keySource: preferred ? "saved" : "request",
    kind: firstKind,
    headers: options.exports[firstKind]?.headers.join("|") ?? "",
  };
  const form = useAppForm({
    defaultValues: defaults,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: aiFormSchema },
    listeners: {
      onChange: ({ fieldApi, formApi }) => {
        if (fieldApi.name === "provider") {
          formApi.setFieldValue("apiKey", "");
          formApi.setFieldValue("model", "");
          setModels([]);
          formApi.setFieldValue(
            "keySource",
            options.providers.some(
              (p) => p.provider === formApi.state.values.provider,
            )
              ? "saved"
              : "request",
          );
        }
        if (fieldApi.name === "kind")
          formApi.setFieldValue(
            "headers",
            options.exports[formApi.state.values.kind]?.headers.join("|") ?? "",
          );
      },
    },
    onSubmit: async ({ value, formApi }) => {
      setNotice(null);
      setSuggestion(null);
      await submitWith(mapping, {
        snapshot: aiSnapshot(value),
        body: {
          ...keySelection(value),
          model: value.model.trim(),
          kind: value.kind,
          headers: value.headers
            .split("|")
            .map((header) => header.trim())
            .filter(Boolean),
        },
      });
      formApi.resetField("apiKey");
      mapping.reset();
    },
  });
  return {
    form,
    suggestion,
    models,
    notice,
    connections,
    mapping,
    catalogue,
    setModels,
  };
}
