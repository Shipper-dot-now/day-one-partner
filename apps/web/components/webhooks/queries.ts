"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type WebhookEndpoint = Schemas["WebhookEndpoint"];
export type WebhookDelivery = Schemas["WebhookDelivery"];
export type NewWebhookEndpoint = Schemas["NewWebhookEndpoint"];

const listPath = "/v1/workspaces/{workspaceId}/webhooks";
const endpointPath = "/v1/workspaces/{workspaceId}/webhooks/{endpointId}";
const endpointsKey = (workspaceId: string) =>
  ["webhooks", workspaceId] as const;
const deliveriesKey = (workspaceId: string, endpointId: string) =>
  ["webhooks", workspaceId, endpointId, "deliveries"] as const;

/** The workspace's endpoints, newest first; never their secrets. */
export function useWebhookEndpoints(workspaceId: string) {
  return useQuery({
    queryKey: endpointsKey(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET(listPath, { params: { path: { workspaceId } }, signal }),
        )
      ).endpoints,
  });
}

/**
 * An endpoint's latest deliveries, refreshed while any is still pending.
 * Each refresh also refreshes the endpoints: a delivery can turn its
 * endpoint off (the receiver answered 410 Gone, or Slack removed it).
 */
export function useWebhookDeliveries(workspaceId: string, endpointId: string) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: deliveriesKey(workspaceId, endpointId),
    queryFn: async ({ signal }) => {
      const { deliveries } = await dataOrThrow(
        api.GET(`${endpointPath}/deliveries`, {
          params: { path: { workspaceId, endpointId } },
          signal,
        }),
      );
      await queryClient.invalidateQueries({
        queryKey: endpointsKey(workspaceId),
        exact: true,
      });
      return deliveries;
    },
    refetchInterval: (query) =>
      query.state.data?.some((delivery) => delivery.status === "pending")
        ? 5000
        : false,
  });
}

/** Adds an endpoint; `onCreated` gets its secret, shown this once. */
export function useCreateWebhookEndpoint(
  workspaceId: string,
  onCreated: (secret: string) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: NewWebhookEndpoint) =>
      dataOrThrow(
        api.POST(listPath, { params: { path: { workspaceId } }, body }),
      ),
    onSuccess: ({ secret }) => {
      onCreated(secret);
      return queryClient.invalidateQueries({
        queryKey: endpointsKey(workspaceId),
        exact: true,
      });
    },
  });
}

export function useUpdateWebhookEndpoint(
  workspaceId: string,
  endpointId: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["WebhookEndpointChanges"]) =>
      dataOrThrow(
        api.PATCH(endpointPath, {
          params: { path: { workspaceId, endpointId } },
          body,
        }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: endpointsKey(workspaceId),
        exact: true,
      }),
  });
}

export function useDeleteWebhookEndpoint(
  workspaceId: string,
  endpointId: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.DELETE(endpointPath, {
          params: { path: { workspaceId, endpointId } },
        }),
      ),
    onSuccess: () => {
      // Its log went with it: don't ask for it again.
      queryClient.removeQueries({
        queryKey: deliveriesKey(workspaceId, endpointId),
      });
      return queryClient.invalidateQueries({
        queryKey: endpointsKey(workspaceId),
        exact: true,
      });
    },
  });
}

/** Replaces the secret; `onRolled` gets the new one, shown this once. */
export function useRollWebhookSecret(
  workspaceId: string,
  endpointId: string,
  onRolled: (secret: string) => void,
) {
  return useMutation({
    mutationFn: async () =>
      (
        await dataOrThrow(
          api.POST(`${endpointPath}/secret`, {
            params: { path: { workspaceId, endpointId } },
          }),
        )
      ).secret,
    onSuccess: onRolled,
  });
}

export function useSendTestWebhook(workspaceId: string, endpointId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST(`${endpointPath}/test`, {
          params: { path: { workspaceId, endpointId } },
        }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: deliveriesKey(workspaceId, endpointId),
      }),
  });
}
