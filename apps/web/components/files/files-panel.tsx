"use client";

import { UploadIcon } from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ACCEPTED, refusalOf } from "./describe";
import { FileRow } from "./file-row";
import { useProgramFiles, useUploadFiles } from "./queries";

type Ref = { workspaceId: string; programId: string };

function Upload({ programRef }: { programRef: Ref }) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useUploadFiles(programRef);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    // Let the same file be chosen again after a refusal.
    event.target.value = "";
    if (files.length === 0) return;
    const refusal = files.map(refusalOf).find((reason) => reason !== null);
    if (refusal) {
      setProblem(refusal);
      return;
    }
    setProblem(null);
    upload.mutate(files, {
      onSuccess: () =>
        toast.success(files.length === 1 ? "File added" : "Files added"),
    });
  }

  return (
    <div className="space-y-3 border-t pt-6">
      <FormError error={problem ?? upload.error} />
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPTED}
        className="sr-only"
        aria-label="Banners or files to add"
        onChange={choose}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={upload.isPending}
        onClick={() => input.current?.click()}
      >
        <UploadIcon />
        {upload.isPending ? "Uploading…" : "Add banners or files"}
      </Button>
      <p className="text-muted-foreground text-xs">
        PNG, JPG, WebP, GIF, PDF or zip, up to 5 MB each. Anyone with a
        file&apos;s link can open it, so affiliates can put banners on their own
        sites.
      </p>
    </div>
  );
}

/** The banners and files the company shares with its approved affiliates. */
export function FilesPanel({
  canManage,
  ...programRef
}: Ref & { canManage: boolean }) {
  const { data: files, isPending, isError } = useProgramFiles(programRef);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Banners and files</CardTitle>
        <CardDescription>
          What your approved affiliates download from their portal. Each image
          comes with banner code that already has the affiliate&apos;s own link.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isPending && <Skeleton className="h-24 w-full" />}
        {isError && (
          <p className="text-destructive text-sm">
            Files couldn&apos;t load. Try again in a moment.
          </p>
        )}
        {files && files.length === 0 && (
          <p className="text-muted-foreground text-sm">No files yet.</p>
        )}
        {files && files.length > 0 && (
          <ul className="divide-y">
            {files.map((file) => (
              <FileRow
                key={file.id}
                file={file}
                canManage={canManage}
                programRef={programRef}
              />
            ))}
          </ul>
        )}
        {canManage && <Upload programRef={programRef} />}
      </CardContent>
    </Card>
  );
}
