"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type PostContent = Schemas["PromoPostInput"];
type ProgramRef = { workspaceId: string; programId: string };

const postsKey = (programId: string) => ["posts", programId] as const;

/** A program's ready-made posts, for the company. */
export function usePosts({ workspaceId, programId }: ProgramRef) {
  return useQuery({
    queryKey: postsKey(programId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/programs/{programId}/posts", {
            params: { path: { workspaceId, programId } },
            signal,
          }),
        )
      ).posts,
  });
}

/** Writes a new post, or rewrites `postId`; `onSaved` runs on success. */
export function useSavePost(
  ref: ProgramRef,
  { postId, onSaved }: { postId?: string | undefined; onSaved: () => void },
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PostContent) =>
      postId
        ? dataOrThrow(
            api.PUT(
              "/v1/workspaces/{workspaceId}/programs/{programId}/posts/{postId}",
              { params: { path: { ...ref, postId } }, body },
            ),
          )
        : dataOrThrow(
            api.POST(
              "/v1/workspaces/{workspaceId}/programs/{programId}/posts",
              {
                params: { path: ref },
                body,
              },
            ),
          ),
    onSuccess: async () => {
      // Refetch first, so a closed editor never shows the old text.
      await queryClient.invalidateQueries({
        queryKey: postsKey(ref.programId),
      });
      onSaved();
    },
  });
}

export function useDeletePost(ref: ProgramRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) =>
      dataOrThrow(
        api.DELETE(
          "/v1/workspaces/{workspaceId}/programs/{programId}/posts/{postId}",
          { params: { path: { ...ref, postId } } },
        ),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: postsKey(ref.programId) }),
  });
}
