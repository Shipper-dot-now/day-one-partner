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

/** An embedded customer's own stats, with the page's pass. */
export function useEmbedStats(pass: string, days: StatsDays) {
  const tz = viewerTimeZone();
  return useQuery({
    queryKey: ["embed-stats", pass, days, tz],
    retry: false,
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/embed/stats", {
          params: {
            header: { authorization: `Bearer ${pass}` },
            query: { days, tz },
          },
          signal,
        }),
      ),
    placeholderData: keepPreviousData,
  });
}

/** One membership's stats on a company's own domain, with its pass. */
export function useSiteStats(
  input: { hostname: string; pass: string; affiliateId: string },
  days: StatsDays,
) {
  const tz = viewerTimeZone();
  const { hostname, pass, affiliateId } = input;
  return useQuery({
    queryKey: ["site-stats", hostname, pass, affiliateId, days, tz],
    retry: false,
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/sites/{hostname}/affiliates/{affiliateId}/stats", {
          params: {
            path: { hostname, affiliateId },
            header: { authorization: `Bearer ${pass}` },
            query: { days, tz },
          },
          signal,
        }),
      ),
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
