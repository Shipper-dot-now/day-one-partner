"use client";

import type { Schemas } from "@dop/api-client";
import { bannerHtml } from "@dop/core";
import { CodeIcon, DownloadIcon } from "lucide-react";
import { useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { Button } from "@/components/ui/button";
import { absoluteUrl, describeFile, isImageType } from "./describe";

type ProgramFile = Schemas["ProgramFile"];

function FileCard({
  file,
  link,
  companyName,
}: {
  file: ProgramFile;
  link: string;
  companyName: string;
}) {
  const [showCode, setShowCode] = useState(false);
  const image = isImageType(file.type);
  // Built here: the address must be full for another site to load it.
  const code = () =>
    bannerHtml({
      imageUrl: absoluteUrl(file.url, window.location.origin),
      link,
      alt: companyName,
      width: file.width,
      height: file.height,
    });
  return (
    <li className="space-y-3 rounded-lg border bg-muted/50 p-4">
      {image && (
        <div className="flex justify-center rounded-md bg-background p-2">
          {/* biome-ignore lint/performance/noImgElement: served by our API, any size. */}
          <img
            src={file.url}
            alt={file.name}
            loading="lazy"
            className="max-h-48 max-w-full object-contain"
          />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium text-sm">{file.name}</p>
          <p className="text-muted-foreground text-xs">{describeFile(file)}</p>
        </div>
        <div className="flex gap-2">
          {image && (
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={showCode}
              onClick={() => setShowCode((shown) => !shown)}
            >
              <CodeIcon />
              {showCode ? "Hide code" : "Banner code"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<a href={file.url} download={file.fileName} />}
          >
            <DownloadIcon />
            Download
          </Button>
        </div>
      </div>
      {showCode && (
        <div className="space-y-1">
          <CodeBlock code={code()} />
          <p className="text-muted-foreground text-xs">
            Paste this into your site. The banner links to {companyName} with
            your link, so sales from it count for you.
          </p>
        </div>
      )}
    </li>
  );
}

/** The company's banners and files, with banner code using the affiliate's link. */
export function AffiliateFiles({
  files,
  link,
  companyName,
}: {
  files: ProgramFile[];
  link: string;
  companyName: string;
}) {
  if (files.length === 0) return null;
  return (
    <div className="space-y-3">
      <h3 className="font-medium text-sm">Banners and files</h3>
      <ul className="space-y-3">
        {files.map((file) => (
          <FileCard
            key={file.id}
            file={file}
            link={link}
            companyName={companyName}
          />
        ))}
      </ul>
    </div>
  );
}
