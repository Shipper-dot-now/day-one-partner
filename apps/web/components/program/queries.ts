"use client";

import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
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

export function useAffiliates(workspaceId: string, programId: string) {
  return useQuery({
    queryKey: programKeys.affiliates(programId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET(
            "/v1/workspaces/{workspaceId}/programs/{programId}/affiliates",
            { params: { path: { workspaceId, programId } }, signal },
          ),
        )
      ).affiliates,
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
