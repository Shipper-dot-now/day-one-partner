"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { SettingsCard } from "@/components/account/settings-card";
import { AgentConnectionList } from "@/components/agents/agent-connection-list";
import { ApiKeyList } from "@/components/agents/api-key-list";
import { ConnectAgent } from "@/components/agents/connect-agent";
import { CreateKeyForm } from "@/components/agents/create-key-form";
import { CodeBlock } from "@/components/code-block";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useCanManage } from "@/components/workspace/queries";

export default function AgentsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const canManage = useCanManage(workspaceId);
  const [created, setCreated] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="AI agents"
        description="Connect Claude, ChatGPT, Cursor or any MCP client. Your agent can set up tracking in your app, move your program over from Rewardful, FirstPromoter, Tolt or Dub, and run it with you: program settings, affiliates, commissions and payouts, asking you before anything that touches money."
      />
      {canManage ? (
        <SettingsCard
          title="API keys"
          description="A key lets an agent act as you in this workspace, and nowhere else. It can't see or make other keys."
        >
          <div className="flex flex-col gap-6">
            {created && (
              <Alert>
                <AlertTitle>Copy it now: you won't see it again</AlertTitle>
                <AlertDescription className="w-full">
                  <div className="mt-2 w-full">
                    <CodeBlock code={created} />
                  </div>
                </AlertDescription>
              </Alert>
            )}
            <CreateKeyForm workspaceId={workspaceId} onCreated={setCreated} />
            <ApiKeyList workspaceId={workspaceId} />
          </div>
        </SettingsCard>
      ) : (
        <SettingsCard
          title="API keys"
          description="Ask an owner or admin of this workspace to create a key for your agent."
        >
          <p className="text-sm text-muted-foreground">
            Agents act with the role of whoever made their key: a member's agent
            can read but not change anything.
          </p>
        </SettingsCard>
      )}
      <ConnectAgent apiKey={created} />
      <SettingsCard
        title="Connected agents"
        description={
          canManage
            ? "Agents people connected by signing in, such as Claude.ai or ChatGPT. Each acts as the person who approved it."
            : "Agents you connected by signing in, such as Claude.ai or ChatGPT."
        }
      >
        <AgentConnectionList workspaceId={workspaceId} />
      </SettingsCard>
    </>
  );
}
