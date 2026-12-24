"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { readBase64 } from "@/lib/read-base64";

type ProgramRef = { workspaceId: string; programId: string };

const path = "/v1/workspaces/{workspaceId}/programs/{programId}/files";
const filesKey = (programId: string) => ["program-files", programId] as const;

/** A program's banners and files, for the company. */
export function useProgramFiles({ workspaceId, programId }: ProgramRef) {
  return useQuery({
    queryKey: filesKey(programId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET(path, {
            params: { path: { workspaceId, programId } },
            signal,
          }),
        )
      ).files,
  });
}

/** Uploads files one after another, so a refusal names the file it hit. */
export function useUploadFiles(ref: ProgramRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        try {
          await dataOrThrow(
            api.POST(path, {
              params: { path: ref },
              body: { fileName: file.name, data: await readBase64(file) },
            }),
          );
        } catch (error) {
          const reason =
            error instanceof ApiError && error.problems[0]
              ? error.problems[0]
              : "Try again in a moment.";
          throw new Error(`${file.name} wasn't added. ${reason}`);
        }
      }
    },
    // Whatever made it in shows, even when a later file was refused.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: filesKey(ref.programId) }),
  });
}

export function useRenameFile(ref: ProgramRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ fileId, name }: { fileId: string; name: string }) =>
      dataOrThrow(
        api.PATCH(`${path}/{fileId}`, {
          params: { path: { ...ref, fileId } },
          body: { name },
        }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: filesKey(ref.programId) }),
  });
}

export function useDeleteFile(ref: ProgramRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) =>
      dataOrThrow(
        api.DELETE(`${path}/{fileId}`, {
          params: { path: { ...ref, fileId } },
        }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: filesKey(ref.programId) }),
  });
}
