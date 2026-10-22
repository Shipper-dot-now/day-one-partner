"use client";
import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AiProvider } from "./ai-options";
import { explain } from "./queries";

const statusKey = (workspaceId: string) => [
  "migration-ai-providers",
  workspaceId,
];
export function useAiProviders(workspaceId: string) {
  return useQuery({
    queryKey: statusKey(workspaceId),
    queryFn: () =>
      explain(
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/migrations/ai/providers", {
            params: { path: { workspaceId } },
          }),
        ),
      ),
  });
}
type ConnectionAction =
  | { action: "connect"; provider: AiProvider; apiKey: string }
  | { action: "default" | "disconnect"; provider: AiProvider };
export function useAiConnections(workspaceId: string) {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (input: ConnectionAction) => {
      if (input.action === "connect")
        return explain(
          dataOrThrow(
            api.POST("/v1/workspaces/{workspaceId}/migrations/ai/providers", {
              params: { path: { workspaceId } },
              body: { provider: input.provider, apiKey: input.apiKey },
            }),
          ),
        );
      const params = { path: { workspaceId, provider: input.provider } };
      if (input.action === "default")
        return explain(
          dataOrThrow(
            api.PUT(
              "/v1/workspaces/{workspaceId}/migrations/ai/providers/{provider}",
              { params },
            ),
          ),
        );
      return explain(
        dataOrThrow(
          api.DELETE(
            "/v1/workspaces/{workspaceId}/migrations/ai/providers/{provider}",
            { params },
          ),
        ),
      );
    },
    onSuccess: (data) => client.setQueryData(statusKey(workspaceId), data),
  });
}
export function aiMapping(
  workspaceId: string,
  body: Schemas["MigrationMappingRequest"],
) {
  return explain(
    dataOrThrow(
      api.POST("/v1/workspaces/{workspaceId}/migrations/mapping", {
        params: { path: { workspaceId } },
        body,
      }),
    ),
  );
}
export function aiModels(
  workspaceId: string,
  body: Schemas["MigrationAiModelsRequest"],
) {
  return explain(
    dataOrThrow(
      api.POST("/v1/workspaces/{workspaceId}/migrations/ai/models", {
        params: { path: { workspaceId } },
        body,
      }),
    ),
  );
}
