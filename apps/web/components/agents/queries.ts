"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type ApiKey = Schemas["ApiKey"];

const keysKey = (workspaceId: string) => ["api-keys", workspaceId] as const;

/** The workspace's API keys, newest first; never the keys themselves. */
export function useApiKeys(workspaceId: string) {
  return useQuery({
    queryKey: keysKey(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/api-keys", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).apiKeys,
  });
}

/** Creates a key; `onCreated` gets it in plain text, shown this once. */
export function useCreateApiKey(
  workspaceId: string,
  onCreated: (key: string) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values: { name: string }) =>
      (
        await dataOrThrow(
          api.POST("/v1/workspaces/{workspaceId}/api-keys", {
            params: { path: { workspaceId } },
            body: values,
          }),
        )
      ).key,
    onSuccess: (key) => {
      onCreated(key);
      return queryClient.invalidateQueries({ queryKey: keysKey(workspaceId) });
    },
  });
}

export function useRevokeApiKey(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (apiKeyId: string) =>
      dataOrThrow(
        api.DELETE("/v1/workspaces/{workspaceId}/api-keys/{apiKeyId}", {
          params: { path: { workspaceId, apiKeyId } },
        }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: keysKey(workspaceId) }),
  });
}
