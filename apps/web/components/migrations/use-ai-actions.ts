"use client";
import { useState } from "react";
import { submitWith } from "@/components/form/submit";
import type { AiProvider } from "./ai-options";
import { aiSnapshot, type useAiAssistant } from "./use-ai-assistant";

type State = ReturnType<typeof useAiAssistant>;
type Report = (error: string | null) => void;
export function useAiActions(state: State) {
  const [error, report] = useState<string | null>(null);
  return {
    error,
    change: (provider: AiProvider, action: "default" | "disconnect") =>
      change(state, report, { provider, action }),
    save: () => save(state, report),
    load: () => load(state, report),
  };
}
async function change(
  state: State,
  report: Report,
  input: { provider: AiProvider; action: "default" | "disconnect" },
) {
  report(null);
  await submitWith(
    {
      mutateAsync: (value: typeof input) =>
        state.connections.mutateAsync(value, {
          onError: (error) => report(error.message),
          onSuccess: () => {
            if (
              input.action === "disconnect" &&
              state.form.state.values.provider === input.provider
            ) {
              state.form.setFieldValue("keySource", "request");
              state.form.setFieldValue("apiKey", "");
              state.form.setFieldValue("model", "");
            }
          },
        }),
    },
    input,
  );
  state.connections.reset();
}
async function save(state: State, report: Report) {
  const value = state.form.state.values;
  if (!value.apiKey.trim()) {
    report("Enter a key before saving a connection.");
    return;
  }
  report(null);
  const input = {
    action: "connect" as const,
    provider: value.provider,
    apiKey: value.apiKey,
  };
  await submitWith(
    {
      mutateAsync: (data: typeof input) =>
        state.connections.mutateAsync(data, {
          onError: (error) => report(error.message),
          onSuccess: () => {
            if (state.form.state.values.provider === value.provider) {
              state.form.setFieldValue("apiKey", "");
              state.form.setFieldValue("keySource", "saved");
            }
          },
        }),
    },
    input,
  );
  state.connections.reset();
}
async function load(state: State, report: Report) {
  report(null);
  const value = state.form.state.values;
  if (value.keySource === "request" && !value.apiKey.trim()) {
    report("Enter a key or choose a saved connection first.");
    return;
  }
  await submitWith(
    {
      mutateAsync: (input: typeof value) =>
        state.catalogue.mutateAsync(input, {
          onSuccess: (result) => {
            const current = state.form.state.values;
            if (
              aiSnapshot(current) !== aiSnapshot(value) ||
              current.apiKey !== value.apiKey
            )
              return;
            state.setModels(result.models);
            if (!result.models.length)
              report(
                "No compatible models were listed. Enter a model ID your key can use.",
              );
          },
          onError: (error) => report(error.message),
        }),
    },
    value,
  );
  state.catalogue.reset();
}
