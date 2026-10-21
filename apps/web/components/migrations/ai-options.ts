import type { Schemas } from "@dop/api-client";
export type AiProvider = Schemas["MigrationAiProviderStatus"]["provider"];
export type ExportKind = Schemas["MigrationNormalizeInput"]["kind"];
export type ExportInfo = Schemas["MigrationExportColumns"] & {
  filename: string;
  bytes: number;
};
export type UploadedExports = Partial<Record<ExportKind, ExportInfo>>;
export const aiProviders = [
  {
    value: "anthropic",
    label: "Anthropic",
    placeholder: "sk-ant-…",
    url: "https://console.anthropic.com/settings/keys",
  },
  {
    value: "openai",
    label: "OpenAI",
    placeholder: "sk-proj-…",
    url: "https://platform.openai.com/api-keys",
  },
  {
    value: "openrouter",
    label: "OpenRouter",
    placeholder: "sk-or-v1-…",
    url: "https://openrouter.ai/settings/keys",
  },
] as const;
export const exportKinds = [
  { value: "promoters", label: "Promoters" },
  { value: "customers", label: "Referred customers" },
  { value: "balances", label: "Unpaid balances" },
] as const;
