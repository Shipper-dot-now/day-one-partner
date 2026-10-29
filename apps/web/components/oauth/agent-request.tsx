"use client";

import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import { PageSkeleton, RequireSession } from "@/components/require-session";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { agentName } from "@/lib/oauth-client";

export type AgentRequest = {
  /** What the agent calls itself when it registers: unverified. */
  name: string;
  /** Where approving sends the person back to, which the agent can't fake. */
  returnsTo: string;
};

/** The agent asking for access, from the authorization's own query. */
export function useAgentRequest() {
  const params = useSearchParams();
  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  return useQuery({
    queryKey: ["oauth-client", clientId],
    enabled: clientId !== "",
    queryFn: async (): Promise<AgentRequest> => {
      return {
        name: await agentName(clientId),
        returnsTo: URL.canParse(redirectUri)
          ? new URL(redirectUri).host
          : "an unknown address",
      };
    },
  });
}

type FrameProps = {
  title: (agent: AgentRequest) => string;
  children: (agent: AgentRequest) => ReactNode;
};

function AgentCard({ title, children }: FrameProps) {
  const agent = useAgentRequest();
  if (agent.isError) {
    return (
      <p className="max-w-md text-center text-sm">
        This connection request isn&apos;t valid any more. Start again from your
        AI tool.
      </p>
    );
  }
  if (!agent.data) return <PageSkeleton />;
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1 className="font-semibold text-2xl tracking-tight">
            {title(agent.data)}
          </h1>
        </CardTitle>
        <CardDescription>
          You&apos;ll go back to <strong>{agent.data.returnsTo}</strong>{" "}
          afterwards. Only continue if you started this there.
        </CardDescription>
      </CardHeader>
      {children(agent.data)}
    </Card>
  );
}

/**
 * The frame of each page an agent's authorization passes through: who is
 * asking and where they'll be sent back, then the page's own question.
 */
export function AgentRequestPage(props: FrameProps) {
  return (
    <RequireSession>
      <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
        <Brand />
        <AgentCard {...props} />
      </div>
    </RequireSession>
  );
}
