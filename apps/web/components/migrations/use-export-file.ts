"use client";
import type { Schemas } from "@dop/api-client";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { submitWith } from "@/components/form/submit";
import type { ExportInfo, ExportKind } from "./ai-options";
import { type SelectedExport, uploadExport } from "./upload-export";

type Options = {
  workspaceId: string;
  source: Schemas["MigrationInput"]["source"];
  kind: ExportKind;
  onContent: (content: string) => void;
  onLoaded: (info: ExportInfo | null) => void;
  onBusy: (busy: boolean) => void;
};
type UploadRequest = {
  selected: SelectedExport;
  token: number;
  signal: AbortSignal;
};
export function useExportFile(options: Options) {
  const [file, setFile] = useState<ExportInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const selected = useRef<SelectedExport | null>(null);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const transfer = useMutation({
    gcTime: 0,
    mutationFn: (input: UploadRequest) =>
      uploadExport({
        workspaceId: options.workspaceId,
        selected: input.selected,
        signal: input.signal,
        onProgress: (status) => {
          if (input.token === generation.current) setFile(status);
        },
      }),
  });
  useEffect(
    () => () => {
      generation.current++;
      controller.current?.abort();
    },
    [],
  );
  function clear() {
    generation.current++;
    controller.current?.abort();
    selected.current = null;
    setFile(null);
    setError(null);
    setReading(false);
    options.onContent("");
    options.onLoaded(null);
    options.onBusy(false);
  }
  async function select(files: File[]) {
    clear();
    const picked = files[0];
    if (!picked) return;
    const problem = exportFileProblem(files, picked);
    if (problem) {
      setError(problem);
      return;
    }
    selected.current = {
      id: crypto.randomUUID(),
      file: picked,
      source: options.source,
      kind: options.kind,
    };
    await run();
  }
  async function run() {
    const picked = selected.current;
    if (!picked) return;
    const token = generation.current;
    const active = new AbortController();
    controller.current = active;
    setError(null);
    setReading(true);
    options.onBusy(true);
    await submitWith(
      {
        mutateAsync: (input: UploadRequest) =>
          transfer.mutateAsync(input, {
            onSuccess: (status) => {
              if (token !== generation.current) return;
              setFile(status);
              options.onContent(status.id);
              options.onLoaded(status);
            },
            onError: (cause) => {
              if (token === generation.current) setError(cause.message);
            },
          }),
      },
      { selected: picked, token, signal: active.signal },
    );
    if (token === generation.current) {
      setReading(false);
      options.onBusy(false);
    }
    transfer.reset();
  }
  return {
    file,
    error,
    reading,
    clear,
    select,
    retry: run,
    canRetry: selected.current !== null && file?.status !== "blocked",
  };
}
function exportFileProblem(files: File[], file: File) {
  if (files.length !== 1) return "Choose one file for each export type.";
  if (!/\.(csv|json)$/i.test(file.name)) return "Choose a CSV or JSON file.";
  if (!file.size) return "This file is empty. Choose a populated export.";
  return null;
}
