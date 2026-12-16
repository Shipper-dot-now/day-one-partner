"use client";
import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { programKeys } from "@/components/program/queries";
import { api } from "@/lib/api";
import { customersKey } from "./customer-queries";
import { explain } from "./queries";

export const connectorKey = (workspaceId: string) => [
  "migration-connectors",
  workspaceId,
];
export function useConnectors(
  workspaceId: string,
  includeDismissed: boolean,
  watchExternalChanges = false,
) {
  return useQuery({
    queryKey: [...connectorKey(workspaceId), includeDismissed],
    queryFn: ({ signal }) =>
      explain(
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/migrations/connectors", {
            params: {
              path: { workspaceId },
              query: { includeDismissed: includeDismissed ? "true" : "false" },
            },
            signal,
          }),
        ),
      ),
    refetchInterval: (query) =>
      query.state.data?.connectors.some((item) =>
        ["discovering", "switching"].includes(item.status),
      )
        ? 2000
        : externalPollInterval(watchExternalChanges, query.state.error),
  });
}
export function useConnectorCreate(workspaceId: string) {
  const client = useQueryClient();
  const [error, setError] = useState<Error | null>(null);
  const mutation = useMutation({
    gcTime: 0,
    mutationFn: (body: Schemas["MigrationConnectorCreate"]) =>
      explain(
        dataOrThrow(
          api.POST("/v1/workspaces/{workspaceId}/migrations/connectors", {
            params: { path: { workspaceId } },
            body,
          }),
        ),
      ),
    onMutate: () => setError(null),
    onError: (failure) => setError(failure),
    onSettled: async () => {
      mutation.reset();
      await client.invalidateQueries({ queryKey: connectorKey(workspaceId) });
    },
  });
  return { ...mutation, error };
}
/** Reads an already-switched import's source again, with its key. */
export function useConnectorRefresh(workspaceId: string, connectorId: string) {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (body: Schemas["MigrationConnectorRefresh"]) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/refresh",
            { params: { path: { workspaceId, connectorId } }, body },
          ),
        ),
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: connectorKey(workspaceId) }),
  });
}
export function useConnectorActions(workspaceId: string, connectorId: string) {
  const client = useQueryClient();
  const path = { workspaceId, connectorId };
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: connectorKey(workspaceId) }),
      client.invalidateQueries({ queryKey: programKeys.programs(workspaceId) }),
      client.invalidateQueries({ queryKey: customersKey(workspaceId) }),
    ]);
  };
  const switchSource = useMutation({
    mutationFn: (body: { fingerprint: string; commissionEmails: boolean }) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/switch",
            {
              params: { path },
              body,
            },
          ),
        ),
      ),
    onSettled: refresh,
  });
  const retry = useMutation({
    mutationFn: () =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/retry",
            { params: { path } },
          ),
        ),
      ),
    onSettled: refresh,
  });
  const restart = useMutation({
    mutationFn: () =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/restart",
            { params: { path } },
          ),
        ),
      ),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () =>
      explain(
        dataOrThrow(
          api.DELETE(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}",
            { params: { path } },
          ),
        ),
      ),
    onSettled: refresh,
  });
  const visibility = useMutation({
    mutationFn: (dismissed: boolean) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/dismiss",
            { params: { path }, body: { dismissed } },
          ),
        ),
      ),
    onSettled: refresh,
  });
  return { switchSource, retry, restart, remove, visibility };
}
export function useConnectorProgram(workspaceId: string, connectorId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["MigrationConnectorProgramMapping"]) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/programs",
            { params: { path: { workspaceId, connectorId } }, body },
          ),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: connectorKey(workspaceId) }),
  });
}

/** Emails the import's approved affiliates their new dashboard link, once. */
export function useConnectorTellAffiliates(
  workspaceId: string,
  connectorId: string,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/tell-affiliates",
            {
              params: { path: { workspaceId, connectorId } },
              body: { confirmed: true },
            },
          ),
        ),
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: connectorKey(workspaceId) }),
  });
}

export function useConnectorSourceStopped(
  workspaceId: string,
  connectorId: string,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/source-stopped",
            {
              params: { path: { workspaceId, connectorId } },
              body: { confirmed: true },
            },
          ),
        ),
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: connectorKey(workspaceId) }),
  });
}

export function useConnectorTerms(workspaceId: string, connectorId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["MigrationConnectorTerms"]) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/terms",
            { params: { path: { workspaceId, connectorId } }, body },
          ),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: connectorKey(workspaceId) }),
  });
}

export function useConnectorCompletion(
  workspaceId: string,
  items: Schemas["MigrationConnectorStatus"][] | undefined,
) {
  const client = useQueryClient();
  const completed = items
    ?.filter((item) => ["completed", "attention"].includes(item.status))
    .map((item) => `${item.id}:${item.status}`)
    .join(",");
  useEffect(() => {
    if (!completed) return;
    void Promise.all([
      client.invalidateQueries({ queryKey: programKeys.programs(workspaceId) }),
      client.invalidateQueries({ queryKey: customersKey(workspaceId) }),
      client.invalidateQueries({
        queryKey: ["migration-history", workspaceId],
      }),
    ]);
  }, [client, completed, workspaceId]);
}

function externalPollInterval(enabled: boolean, error: Error | null) {
  return enabled && !error ? 5000 : false;
}
