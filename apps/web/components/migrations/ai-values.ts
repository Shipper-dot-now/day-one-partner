import { z } from "zod";
import type { AiProvider, ExportKind } from "./ai-options";
export const aiInitialValues = {
  provider: "anthropic" as AiProvider,
  apiKey: "",
  keySource: "request" as "request" | "saved",
  model: "",
  kind: "promoters" as ExportKind,
  headers: "",
};
export const aiFormSchema = z
  .object({
    provider: z.enum(["anthropic", "openai", "openrouter"]),
    keySource: z.enum(["request", "saved"]),
    apiKey: z.string(),
    model: z.string().trim().min(1, "Choose a model or enter its ID."),
    kind: z.enum(["promoters", "customers", "balances"]),
    headers: z.string().min(1, "Upload an export or enter its column names."),
  })
  .refine(
    (value) => value.keySource === "saved" || value.apiKey.trim().length > 0,
    { path: ["apiKey"], message: "Enter your provider key." },
  )
  .refine(
    ({ provider, model }) =>
      provider === "openrouter"
        ? /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:-]+$/.test(model.trim())
        : /^[A-Za-z0-9._:-]+$/.test(model.trim()),
    {
      path: ["model"],
      message: "Enter a model ID; OpenRouter uses provider/model.",
    },
  );
export type AiValues = typeof aiInitialValues;
export function keySelection(value: AiValues) {
  return {
    provider: value.provider,
    useSavedKey: value.keySource === "saved",
    ...(value.keySource === "request" ? { apiKey: value.apiKey } : {}),
  };
}
