import { AI_PROVIDERS } from "@dop/db";
import { z } from "@hono/zod-openapi";

export const AiProvider = z.enum(AI_PROVIDERS);
export type AiProvider = z.infer<typeof AiProvider>;
export const AiKeySelection = z
  .object({
    provider: AiProvider,
    apiKey: z.string().trim().min(1).max(1000).optional(),
    useSavedKey: z.boolean().default(false),
  })
  .refine(
    (value) => (value.useSavedKey ? !value.apiKey : Boolean(value.apiKey)),
    "Choose a saved connection or supply a key for this request.",
  );
export const AiConnectRequest = z
  .object({
    provider: AiProvider,
    apiKey: z.string().trim().min(1).max(1000),
  })
  .openapi("MigrationAiConnectRequest");
export const AiProviderStatus = z
  .object({
    provider: AiProvider,
    isDefault: z.boolean(),
    verifiedAt: z.iso.datetime(),
  })
  .openapi("MigrationAiProviderStatus");
export const AiProviderList = z
  .object({ providers: z.array(AiProviderStatus) })
  .openapi("MigrationAiProviderList");
export const AiModelsRequest = AiKeySelection.openapi(
  "MigrationAiModelsRequest",
);
export const AiModelList = z
  .object({
    models: z.array(z.object({ id: z.string(), name: z.string() })),
  })
  .openapi("MigrationAiModelList");
