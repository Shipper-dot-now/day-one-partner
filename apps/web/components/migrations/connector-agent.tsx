"use client";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export const agentInstructions = `Help me migrate my affiliate program to Day One Partner using the Day One Partner MCP server. Call get_setup_guide and follow it. Check the workspace and Stripe connection with get_setup_status. If my current platform isn't connected yet, ask me to connect it on the dashboard's Import page; never ask me to put credentials in chat. Show me the source's summary and start the import only after I approve. Keep unsupported records inactive and payouts held. Help me update and verify tracking in my app. After import, ask me to turn off source commissions and payouts, then record my explicit confirmation with confirm_migration_source_stopped. Never stop Stripe subscriptions. Report any records that still need review.`;

export function ConnectorAgent({ workspaceId }: { workspaceId: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(agentInstructions);
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return (
    <div className="space-y-2 border-t pt-4">
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          void copy();
        }}
      >
        Let your agent do it
      </Button>
      <p className="text-xs text-muted-foreground" role="status">
        {state === "copied"
          ? "Instructions copied. Paste them into your coding assistant with the Day One Partner MCP server connected."
          : "Your agent needs the Day One Partner MCP server and access to your app's code."}{" "}
        <Link
          href={`/workspaces/${workspaceId}/agents`}
          className="underline underline-offset-2"
        >
          Connect your agent
        </Link>
      </p>
      {state === "failed" && (
        <details open>
          <summary className="text-sm">Copy these instructions</summary>
          <textarea
            className="mt-2 min-h-36 w-full rounded-lg border p-3 text-sm"
            aria-label="Agent migration instructions"
            readOnly
            value={agentInstructions}
          />
        </details>
      )}
    </div>
  );
}
