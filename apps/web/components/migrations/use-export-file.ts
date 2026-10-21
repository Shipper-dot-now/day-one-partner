"use client";
import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { submitWith } from "@/components/form/submit";
import { api } from "@/lib/api";
import type { ExportInfo, ExportKind } from "./ai-options";
import { explain } from "./queries";

export function useExportFile(options: {
  workspaceId: string;
  source: Schemas["MigrationInput"]["source"];
  kind: ExportKind;
  onContent: (content: string) => void;
  onLoaded: (info: ExportInfo | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [file, setFile] = useState<ExportInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const generation = useRef(0);
  const inspect = useMutation({
    gcTime: 0,
    mutationFn: (content: string) =>
      explain(
        dataOrThrow(
          api.POST("/v1/workspaces/{workspaceId}/migrations/columns", {
            params: { path: { workspaceId: options.workspaceId } },
            body: {
              source: options.source,
              kind: options.kind,
              content,
              mapping: {},
              format: content.trim().startsWith("[") ? "json" : "csv",
            },
          }),
        ),
      ),
  });
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  function clear() {
    generation.current++;
    setFile(null);
    setError(null);
    setReading(false);
    options.onContent("");
    options.onLoaded(null);
    options.onBusy(false);
  }
  async function select(files: File[]) {
    clear();
    const token = generation.current;
    const picked = files[0];
    if (!picked) return;
    const problem = exportFileProblem(files, picked);
    if (problem) {
      setError(problem);
      return;
    }
    await read(picked, token);
  }
  async function read(picked: File, token: number) {
    setReading(true);
    options.onBusy(true);
    try {
      const content = await picked.text();
      if (token !== generation.current) return;
      await submitWith(
        {
          mutateAsync: (value: string) =>
            inspect.mutateAsync(value, {
              onSuccess: (result) => {
                if (token !== generation.current) return;
                const info = {
                  ...result,
                  filename: picked.name,
                  bytes: picked.size,
                };
                setFile(info);
                options.onContent(value);
                options.onLoaded(info);
              },
              onError: (cause) => {
                if (token === generation.current) setError(cause.message);
              },
            }),
        },
        content,
      );
    } catch (cause) {
      if (token === generation.current) setError(fileReadError(cause));
    } finally {
      if (token === generation.current) {
        setReading(false);
        options.onBusy(false);
      }
      inspect.reset();
    }
  }
  return { file, error, reading, clear, select };
}

function exportFileProblem(files: File[], file: File) {
  if (files.length !== 1) return "Choose one file for each export type.";
  if (!/\.(csv|json)$/i.test(file.name)) return "Choose a CSV or JSON file.";
  if (file.size > 1_000_000) return "Use a file smaller than 1 MB.";
  return null;
}

function fileReadError(error: unknown) {
  return error instanceof Error ? error.message : "Could not read this file.";
}
