"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Announcement = Schemas["Announcement"];
export type NewAnnouncement = Schemas["NewAnnouncement"];

const path = "/v1/workspaces/{workspaceId}/announcements";
const listKey = (workspaceId: string) =>
  ["announcements", workspaceId] as const;

/** What the workspace has sent its affiliates, newest first. */
export function useAnnouncements(workspaceId: string) {
  return useQuery({
    queryKey: listKey(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET(path, { params: { path: { workspaceId } }, signal }),
        )
      ).announcements,
  });
}

/** How many people an announcement would reach: all programs, or one. */
export function useAnnouncementAudience(
  workspaceId: string,
  programId: string | null,
) {
  return useQuery({
    queryKey: [...listKey(workspaceId), "audience", programId] as const,
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET(`${path}/audience`, {
            params: {
              path: { workspaceId },
              query: programId ? { programId } : {},
            },
            signal,
          }),
        )
      ).recipients,
  });
}

/** Sends an announcement, or a test of it to the sender alone. */
export function useSendAnnouncement(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: NewAnnouncement) =>
      dataOrThrow(api.POST(path, { params: { path: { workspaceId } }, body })),
    onSuccess: ({ announcement }) =>
      announcement
        ? queryClient.invalidateQueries({ queryKey: listKey(workspaceId) })
        : undefined,
  });
}

export type Subscription = Schemas["AnnouncementSubscription"];
const subscriptionPath = "/v1/announcements/subscription";

/** Whose announcements a stop link is about, and whether they still come. */
export function useSubscription(token: string) {
  return useQuery({
    queryKey: ["announcement-subscription", token] as const,
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET(subscriptionPath, { params: { query: { token } }, signal }),
      ),
    enabled: token.length > 0,
    retry: false,
  });
}

export function useSetSubscription(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (subscribed: boolean) =>
      dataOrThrow(api.POST(subscriptionPath, { body: { token, subscribed } })),
    onSuccess: (data) =>
      queryClient.setQueryData(["announcement-subscription", token], data),
  });
}
