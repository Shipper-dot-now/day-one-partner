"use client";

import { QrCodeIcon } from "lucide-react";
import { useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { Button } from "@/components/ui/button";
import { QrCode } from "./qr-code";

/** A link to copy, with its QR code shown or one click away. */
export function ShareLink({
  url,
  fileName,
  qrShown = false,
}: {
  url: string;
  fileName: string;
  /** Show the QR code from the start. */
  qrShown?: boolean;
}) {
  const [showQr, setShowQr] = useState(qrShown);
  return (
    <div className="space-y-2">
      <CodeBlock code={url} />
      {showQr && <QrCode url={url} fileName={fileName} />}
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={showQr}
        onClick={() => setShowQr((shown) => !shown)}
      >
        <QrCodeIcon />
        {showQr ? "Hide QR code" : "QR code"}
      </Button>
    </div>
  );
}
