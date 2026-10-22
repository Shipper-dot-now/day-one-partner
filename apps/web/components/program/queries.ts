"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const programKeys = {
  programs: (workspaceId: string) => ["programs", workspaceId] as const,
  affiliates: (programId: string) => ["affiliates", programId] as const,
  memberships: ["memberships"] as const,
  publicProgram: (slug: string) => ["public-program", slug] as const,
};

/** The workspace's programs; the dashboard manages the first for now. */
export function usePrograms(workspaceId: string) {
  return useQuery({
    queryKey: programKeys.programs(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/programs", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).programs,
  });
}

export type AffiliateFilter = {
  search: string;
  status: Schemas["Affiliate"]["status"] | "all";
};

export function useAffiliates(
  workspaceId: string,
  programId: string,
  filter: AffiliateFilter,
) {
  return useInfiniteQuery({
    queryKey: [...programKeys.affiliates(programId), workspaceId, filter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      dataOrThrow(
        api.GET(
          "/v1/workspaces/{workspaceId}/programs/{programId}/affiliates",
          {
            params: {
              path: { workspaceId, programId },
              query: {
                search: filter.search,
                ...(filter.status === "all" ? {} : { status: filter.status }),
                ...(pageParam ? { before: pageParam } : {}),
                limit: 50,
              },
            },
            signal,
          },
        ),
      ),
    getNextPageParam: (page) => page.nextBefore,
  });
}

/** The programs the signed-in user has joined, as an affiliate. */
export function useMemberships() {
  return useQuery({
    queryKey: programKeys.memberships,
    queryFn: async ({ signal }) =>
      (await dataOrThrow(api.GET("/v1/me/memberships", { signal })))
        .memberships,
  });
}

export function usePublicProgram(slug: string) {
  return useQuery({
    queryKey: programKeys.publicProgram(slug),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/programs/{slug}", {
          params: { path: { slug } },
          signal,
        }),
      ),
  });
}
