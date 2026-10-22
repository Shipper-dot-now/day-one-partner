"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";

const instructions = `Help me migrate my affiliate program to Day One Partner. Read the day-one-partner-setup skill or call get_setup_guide on the Day One Partner MCP server first. Use get_setup_status and list_programs to check the configured workspace and Stripe connection. Source credentials must be configured in the MCP server's local environment; never ask me to paste secrets into chat. Use connect_migration_source, then get_migration_connector to inspect the discovered counts, balances and issues. Show me the summary and ask for explicit approval before switch_migration_source. Only confirm source processing has stopped after I have stopped commission processing and payouts on the old platform. Resolve unsupported terms with map_migration_program only after I confirm an existing program matches the original terms. Keep unresolved customers inactive. If you can access my application repository, follow the setup skill to replace the tracking script and verify Stripe attribution. Report any missing access or unresolved records.`;
export function ConnectorAgent() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(instructions);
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
          : "Your agent can connect the source through our MCP server and update your tracking script with access to your application."}
      </p>
      {state === "failed" && (
        <details open>
          <summary className="text-sm">Copy these instructions</summary>
          <textarea
            className="mt-2 min-h-36 w-full rounded-lg border p-3 text-sm"
            aria-label="Agent migration instructions"
            readOnly
            value={instructions}
          />
        </details>
      )}
    </div>
  );
}
