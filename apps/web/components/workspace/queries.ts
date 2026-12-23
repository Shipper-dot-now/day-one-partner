"use client";

import { dataOrThrow } from "@dop/api-client";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { authClient, unwrap } from "@/lib/auth-client";
import { SALE_PROVIDERS, type SaleProvider } from "@/lib/payment-providers";

export const queryKeys = {
  workspaces: ["workspaces"] as const,
  workspaceCreation: ["workspace-creation"] as const,
  workspace: (id: string) => ["workspace", id] as const,
  stripe: (id: string) => ["stripe", id] as const,
  provider: (id: string, provider: PaymentProvider) =>
    ["payment-provider", id, provider] as const,
  setupCheck: (id: string) => ["setup-check", id] as const,
};

export function useWorkspaces() {
  return useQuery({
    queryKey: queryKeys.workspaces,
    queryFn: ({ signal }) =>
      unwrap(authClient.organization.list({ fetchOptions: { signal } })),
  });
}

/** Whether this person can create a workspace here, and why not. */
export function useWorkspaceCreation() {
  return useQuery({
    queryKey: queryKeys.workspaceCreation,
    queryFn: ({ signal }) =>
      dataOrThrow(api.GET("/v1/me/workspace-creation", { signal })),
    staleTime: 60_000,
  });
}

/** The workspace with its members and pending invitations. */
export function useWorkspace(workspaceId: string) {
  return useQuery({
    queryKey: queryKeys.workspace(workspaceId),
    queryFn: ({ signal }) =>
      unwrap(
        authClient.organization.getFullOrganization({
          fetchOptions: { signal },
          query: { organizationId: workspaceId },
        }),
      ),
  });
}

/** The workspace's Stripe connection, and how to create a restricted key. */
export function useStripeConnection(workspaceId: string) {
  return useQuery({
    queryKey: queryKeys.stripe(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/stripe", {
          params: { path: { workspaceId } },
          signal,
        }),
      ),
  });
}

export type PaymentProvider = "paddle" | "polar";

/** The workspace's Paddle or Polar connection, and how to create a key. */
export function useProviderConnection(
  workspaceId: string,
  provider: PaymentProvider,
) {
  return useQuery({
    queryKey: queryKeys.provider(workspaceId, provider),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/payment-providers/{provider}", {
          params: { path: { workspaceId, provider } },
          signal,
        }),
      ),
  });
}

/**
 * The providers this workspace has connected and working, Stripe first.
 * Undefined until all three are known.
 */
export function useConnectedProviders(
  workspaceId: string,
): SaleProvider[] | undefined {
  const connections = {
    stripe: useStripeConnection(workspaceId).data,
    paddle: useProviderConnection(workspaceId, "paddle").data,
    polar: useProviderConnection(workspaceId, "polar").data,
  };
  if (SALE_PROVIDERS.some((provider) => !connections[provider])) {
    return undefined;
  }
  return SALE_PROVIDERS.filter(
    (provider) => connections[provider]?.connection?.status === "active",
  );
}

/**
 * Whether this install bills live money: it accepts only live Stripe
 * accounts and keys then, so setup copy mustn't suggest test mode.
 * Undefined until known.
 */
export function useLivemode(workspaceId: string): boolean | undefined {
  return useStripeConnection(workspaceId).data?.keySetup.livemode;
}

/** "Check my setup": whether tracking and the payment connection actually work. */
export function useSetupCheck(workspaceId: string) {
  return useQuery({
    queryKey: queryKeys.setupCheck(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/setup-check", {
          params: { path: { workspaceId } },
          signal,
        }),
      ),
  });
}

/** The signed-in user's roles in the workspace (Better Auth joins several with commas). */
function useRoles(workspaceId: string): string[] {
  const { data: session } = authClient.useSession();
  const { data: workspace } = useWorkspace(workspaceId);
  const role = workspace?.members.find(
    (member) => member.userId === session?.user.id,
  )?.role;
  return role?.split(",") ?? [];
}

/** Whether the signed-in user may change workspace settings. */
export function useCanManage(workspaceId: string): boolean {
  const roles = useRoles(workspaceId);
  return roles.includes("owner") || roles.includes("admin");
}

/** Whether the signed-in user owns the workspace, e.g. to manage billing. */
export function useIsOwner(workspaceId: string): boolean {
  return useRoles(workspaceId).includes("owner");
}

export type Workspace = typeof authClient.$Infer.ActiveOrganization;
export type WorkspaceList = (typeof authClient.$Infer.Organization)[];
export type WorkspaceMember = Workspace["members"][number];

export async function invalidateWorkspace(client: QueryClient, id: string) {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.workspace(id) }),
    client.invalidateQueries({ queryKey: queryKeys.workspaces }),
  ]);
}
