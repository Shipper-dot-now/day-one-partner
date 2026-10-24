"use client";

import { DownloadIcon } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Dark on white whatever the theme: scanners need the contrast. */
const OPTIONS = { margin: 2, color: { dark: "#000000", light: "#ffffff" } };

type Shown =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; url: string; svg: string };

function save(href: string, fileName: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
}

/** A QR code for `url`, with PNG and SVG downloads named after `fileName`. */
export function QrCode({
  url,
  fileName,
  compact = false,
}: {
  url: string;
  fileName: string;
  /** Smaller, with the downloads underneath: for tight spaces. */
  compact?: boolean;
}) {
  const [shown, setShown] = useState<Shown>({ state: "loading" });

  useEffect(() => {
    let current = true;
    // Never leave the previous link's code on screen while this one renders.
    setShown({ state: "loading" });
    QRCode.toString(url, { ...OPTIONS, type: "svg" })
      .then((svg) => {
        if (!current) return;
        setShown({
          state: "ready",
          url,
          svg: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        });
      })
      .catch(() => {
        if (current) setShown({ state: "failed" });
      });
    return () => {
      current = false;
    };
  }, [url]);

  if (shown.state === "failed") {
    return (
      <p className="text-destructive text-sm">
        This link is too long for a QR code. Try a shorter page address.
      </p>
    );
  }
  const size = compact ? "size-28" : "size-40";
  if (shown.state === "loading") {
    return <div className={cn(size, "rounded-md bg-muted")} />;
  }

  async function savePng(target: string) {
    // Only built when asked for: a large PNG on every keystroke is waste.
    save(
      await QRCode.toDataURL(target, { ...OPTIONS, width: 1024 }),
      `${fileName}.png`,
    );
  }

  return (
    <div
      className={cn(
        "flex gap-4",
        compact ? "flex-col items-center gap-2" : "flex-wrap items-end",
      )}
    >
      {/* biome-ignore lint/performance/noImgElement: a generated data URL, nothing for next/image to optimise. */}
      <img
        src={shown.svg}
        alt={`QR code for ${shown.url}`}
        className={cn(size, "rounded-md border")}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => void savePng(shown.url)}
        >
          <DownloadIcon />
          PNG
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => save(shown.svg, `${fileName}.svg`)}
        >
          <DownloadIcon />
          SVG
        </Button>
      </div>
    </div>
  );
}
