"use client";

import type { Schemas } from "@dop/api-client";
import { FileIcon, PencilIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeFile, isImageType } from "./describe";
import { useDeleteFile, useRenameFile } from "./queries";

type ProgramFile = Schemas["ProgramFile"];
type Ref = { workspaceId: string; programId: string };

/** A small look at the file: the image itself, or a file icon. */
export function FilePreview({ file }: { file: ProgramFile }) {
  if (!isImageType(file.type)) {
    return (
      <div className="flex size-16 shrink-0 items-center justify-center rounded-md border bg-muted">
        <FileIcon className="size-6 text-muted-foreground" />
      </div>
    );
  }
  return (
    // biome-ignore lint/performance/noImgElement: served by our API, any size.
    <img
      src={file.url}
      alt=""
      loading="lazy"
      className="size-16 shrink-0 rounded-md border bg-muted object-contain"
    />
  );
}

function RenameForm({
  file,
  programRef,
  onDone,
}: {
  file: ProgramFile;
  programRef: Ref;
  onDone: () => void;
}) {
  const [name, setName] = useState(file.name);
  const rename = useRenameFile(programRef);
  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === file.name) return onDone();
    rename.mutate(
      { fileId: file.id, name: trimmed },
      {
        onSuccess: onDone,
        onError: () => toast.error("Couldn't rename the file."),
      },
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-1 items-center gap-2">
      <Input
        aria-label="File name"
        value={name}
        maxLength={100}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
      <Button size="sm" type="submit" disabled={rename.isPending}>
        Save
      </Button>
      <Button size="sm" variant="ghost" type="button" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}

/** One file in the company's list: what it is, and renaming or removing it. */
export function FileRow({
  file,
  canManage,
  programRef,
}: {
  file: ProgramFile;
  canManage: boolean;
  programRef: Ref;
}) {
  const [renaming, setRenaming] = useState(false);
  const remove = useDeleteFile(programRef);
  return (
    <li className="flex items-center gap-3 py-3">
      <FilePreview file={file} />
      {renaming ? (
        <RenameForm
          file={file}
          programRef={programRef}
          onDone={() => setRenaming(false)}
        />
      ) : (
        <div className="min-w-0 flex-1 space-y-0.5">
          <a
            href={file.url}
            target="_blank"
            rel="noreferrer"
            className="block truncate font-medium text-sm hover:underline"
          >
            {file.name}
          </a>
          <p className="text-muted-foreground text-xs">{describeFile(file)}</p>
        </div>
      )}
      {canManage && !renaming && (
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Rename ${file.name}`}
            onClick={() => setRenaming(true)}
          >
            <PencilIcon />
          </Button>
          <ConfirmAction
            label="Remove"
            title={`Remove ${file.name}?`}
            description="Affiliates won't see it any more, and its link stops working, so banners they've already put on their sites will break. This can't be undone."
            confirmLabel="Remove file"
            variant="ghost"
            pending={remove.isPending}
            onConfirm={(close) =>
              remove.mutate(file.id, {
                onSuccess: () => {
                  close();
                  toast.success("File removed");
                },
                onError: () => toast.error("Couldn't remove the file."),
              })
            }
          />
        </div>
      )}
    </li>
  );
}
