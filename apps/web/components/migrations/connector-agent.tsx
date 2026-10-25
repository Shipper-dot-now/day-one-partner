"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export const agentInstructions = `Help me migrate my affiliate program to Day One Partner. Read the day-one-partner-setup skill or call get_setup_guide on the Day One Partner MCP server. Check the workspace and Stripe connection, then connect the source and show me its summary. Never ask me to put credentials in chat. Start the import after I approve. Keep unsupported records inactive and payouts held. Help me update and verify tracking in my app. After import, ask me to turn off source commissions and payouts, then record my explicit confirmation with confirm_migration_source_stopped. Never stop Stripe subscriptions. Report any records that still need review.`;
export function ConnectorAgent() {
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
          : "Use an MCP client that can access your workspace and app repository."}
      </p>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          Set up the MCP server
        </summary>
        <p className="mt-2 text-xs text-muted-foreground">
          Configure the Day One Partner stdio server in your MCP client using
          Node 24.11 or newer and the path to apps/mcp/src/index.ts. Set
          DOP_API_URL, DOP_WEB_URL and DOP_WORKSPACE_ID. Add DOP_SESSION_COOKIE
          and the provider credential variables there too, including
          DOP_FIRSTPROMOTER_API_KEY and DOP_FIRSTPROMOTER_ACCOUNT_ID for
          FirstPromoter. Keep secret values in the client&apos;s protected
          environment settings, never in chat. See apps/mcp/README.md for the
          client configuration example.
        </p>
      </details>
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
