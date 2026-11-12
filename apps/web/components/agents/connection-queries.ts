"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type AgentConnection = Schemas["AgentConnection"];

const connectionsKey = (workspaceId: string) =>
  ["agent-connections", workspaceId] as const;

/**
 * Agents connected by signing in, most recently active first: everyone's
 * for owners and admins, a member's own for them.
 */
export function useAgentConnections(workspaceId: string) {
  return useQuery({
    queryKey: connectionsKey(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/agent-connections", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).agentConnections,
  });
}

export function useDisconnectAgent(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (connectionId: string) =>
      dataOrThrow(
        api.DELETE(
          "/v1/workspaces/{workspaceId}/agent-connections/{connectionId}",
          { params: { path: { workspaceId, connectionId } } },
        ),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: connectionsKey(workspaceId),
      }),
  });
}
