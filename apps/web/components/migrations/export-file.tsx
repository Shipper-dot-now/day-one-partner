"use client";
import type { Schemas } from "@dop/api-client";
import { FileCheck, Upload, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useFieldContext } from "@/components/form/context";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import type { ExportInfo, ExportKind } from "./ai-options";
import { useExportFile } from "./use-export-file";

export function ExportFile(props: {
  label: string;
  description: string;
  workspaceId: string;
  source: Schemas["MigrationInput"]["source"];
  kind: ExportKind;
  onLoaded: (info: ExportInfo | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const field = useFieldContext<string>();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const upload = useExportFile({ ...props, onContent: field.handleChange });
  return (
    <Field className="min-w-0 rounded-xl border bg-card p-4">
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <FieldDescription>{props.description}</FieldDescription>
      <label
        htmlFor={id}
        data-testid={`drop-${props.kind}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void upload.select([...event.dataTransfer.files]);
        }}
        className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-3 py-5 text-center text-sm transition-colors focus-within:ring-2 focus-within:ring-ring ${dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-muted/40"}`}
      >
        <Upload className="size-5 text-muted-foreground" aria-hidden="true" />
        <span>
          {upload.reading ? "Reading file…" : "Drag your export here"}
        </span>
        <span className="text-muted-foreground text-xs">
          or <span className="underline underline-offset-4">browse files</span>
        </span>
        <input
          ref={input}
          id={id}
          type="file"
          accept=".csv,.json"
          aria-label={props.label}
          className="sr-only"
          onChange={(event) => {
            void upload.select([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </label>
      <p className="text-muted-foreground text-xs">
        CSV or JSON · up to 500 records · 1 MB
      </p>
      {upload.file && (
        <div
          className="flex items-start gap-2 rounded-lg bg-muted/50 p-3"
          role="status"
        >
          <FileCheck
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">{upload.file.filename}</p>
            <p className="text-muted-foreground text-xs">
              {upload.file.records}{" "}
              {upload.file.records === 1 ? "record" : "records"} ·{" "}
              {upload.file.headers.length} columns
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Clear ${props.label}`}
            onClick={() => {
              upload.clear();
              if (input.current) input.current.value = "";
            }}
          >
            <X className="size-4" />
          </Button>
        </div>
      )}
      {upload.error && <FieldError>{upload.error}</FieldError>}
    </Field>
  );
}
