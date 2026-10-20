"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

type ProgramRef = { workspaceId: string; programId: string };

const settingsKey = (programId: string) => ["embed", programId] as const;

/** Where the refer-a-friend page lives, and whether it has a secret yet. */
export function useEmbedSettings(ref: ProgramRef) {
  return useQuery({
    queryKey: settingsKey(ref.programId),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/programs/{programId}/embed", {
          params: { path: ref },
          signal,
        }),
      ),
  });
}

/** Creates or replaces the secret; resolves to it, shown this once. */
export function useRotateSecret(ref: ProgramRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (
        await dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/programs/{programId}/embed/secret",
            { params: { path: ref } },
          ),
        )
      ).secret,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: settingsKey(ref.programId) }),
  });
}
