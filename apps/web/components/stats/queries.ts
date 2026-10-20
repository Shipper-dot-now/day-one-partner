"use client";

import { dataOrThrow } from "@dop/api-client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type StatsDays = "7" | "30" | "90";

/** Days are counted in the viewer's own time zone. */
function viewerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function useProgramStats(workspaceId: string, days: StatsDays) {
  const tz = viewerTimeZone();
  return useQuery({
    queryKey: ["stats", workspaceId, days, tz],
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/stats", {
          params: { path: { workspaceId }, query: { days, tz } },
          signal,
        }),
      ),
    // Keep the old chart up while a new range loads.
    placeholderData: keepPreviousData,
  });
}

export function useMembershipStats(affiliateId: string, days: StatsDays) {
  const tz = viewerTimeZone();
  return useQuery({
    queryKey: ["membership-stats", affiliateId, days, tz],
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/me/memberships/{affiliateId}/stats", {
          params: { path: { affiliateId }, query: { days, tz } },
          signal,
        }),
      ),
    placeholderData: keepPreviousData,
  });
}
