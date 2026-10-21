"use client";

import { DownloadIcon } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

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
export function QrCode({ url, fileName }: { url: string; fileName: string }) {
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
  if (shown.state === "loading") {
    return <div className="size-40 rounded-md bg-muted" />;
  }

  async function savePng(target: string) {
    // Only built when asked for: a large PNG on every keystroke is waste.
    save(
      await QRCode.toDataURL(target, { ...OPTIONS, width: 1024 }),
      `${fileName}.png`,
    );
  }

  return (
    <div className="flex flex-wrap items-end gap-4">
      {/* biome-ignore lint/performance/noImgElement: a generated data URL, nothing for next/image to optimise. */}
      <img
        src={shown.svg}
        alt={`QR code for ${shown.url}`}
        className="size-40 rounded-md border"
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
