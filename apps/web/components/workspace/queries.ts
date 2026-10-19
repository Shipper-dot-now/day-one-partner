"use client";

import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { authClient, unwrap } from "@/lib/auth-client";

export const queryKeys = {
  workspaces: ["workspaces"] as const,
  workspace: (id: string) => ["workspace", id] as const,
  stripe: (id: string) => ["stripe", id] as const,
  setupCheck: (id: string) => ["setup-check", id] as const,
};

export function useWorkspaces() {
  return useQuery({
    queryKey: queryKeys.workspaces,
    queryFn: () => unwrap(authClient.organization.list()),
  });
}

/** The workspace with its members and pending invitations. */
export function useWorkspace(workspaceId: string) {
  return useQuery({
    queryKey: queryKeys.workspace(workspaceId),
    queryFn: () =>
      unwrap(
        authClient.organization.getFullOrganization({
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

/** "Check my setup": whether tracking and Stripe actually work. */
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

/** Whether the signed-in user may change workspace settings. */
export function useCanManage(workspaceId: string): boolean {
  const { data: session } = authClient.useSession();
  const { data: workspace } = useWorkspace(workspaceId);
  const role = workspace?.members.find(
    (member) => member.userId === session?.user.id,
  )?.role;
  return role === "owner" || role === "admin";
}
