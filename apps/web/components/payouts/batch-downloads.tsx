"use client";

import { ApiError, type Schemas } from "@dop/api-client";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadPayoutFile, type PayoutFileFormat } from "./queries";

const formats: { format: PayoutFileFormat; label: string }[] = [
  { format: "paypal", label: "PayPal file" },
  { format: "wise", label: "Wise file" },
  { format: "csv", label: "CSV" },
];

/**
 * A provider's file appears while someone in it still waits to be paid that
 * way: it pays only them, so it can't pay anyone twice. The CSV is the
 * record of the whole batch.
 */
function formatsFor(batch: Schemas["PayoutBatch"], currency: string) {
  const methods = new Set(
    batch.payouts
      // Payouts being sent through PayPal are in no file.
      .filter(
        (p) =>
          p.amount.currency === currency &&
          p.status === "pending" &&
          !p.sentVia,
      )
      .map((p) => p.method),
  );
  return formats.filter(
    ({ format }) => format === "csv" || methods.has(format),
  );
}

/** One row of download buttons per currency in the batch. */
export function BatchDownloads({
  workspaceId,
  batch,
}: {
  workspaceId: string;
  batch: Schemas["PayoutBatch"];
}) {
  const [busy, setBusy] = useState<string | null>(null);
  async function download(format: PayoutFileFormat, currency: string) {
    setBusy(`${format}:${currency}`);
    try {
      await downloadPayoutFile({ workspaceId, batch, format, currency });
    } catch (error) {
      const problem =
        error instanceof ApiError && error.message === "stale_payout"
          ? error.problems[0]
          : undefined;
      toast.error(problem ?? "Couldn't download the file. Try again.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="space-y-2">
      {batch.currencies.map((currency) => (
        <div key={currency} className="flex flex-wrap items-center gap-2">
          {batch.currencies.length > 1 && (
            <span className="w-10 font-medium text-sm">{currency}</span>
          )}
          {formatsFor(batch, currency).map(({ format, label }) => (
            <Button
              key={format}
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void download(format, currency)}
            >
              <DownloadIcon />
              {busy === `${format}:${currency}` ? "Downloading…" : label}
            </Button>
          ))}
        </div>
      ))}
    </div>
  );
}
