"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { Suspense } from "react";
import { FormError } from "@/components/form/form-parts";
import { AgentRequestPage } from "@/components/oauth/agent-request";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaces } from "@/components/workspace/queries";
import { authClient, unwrap } from "@/lib/auth-client";
import { continueAfterLogin } from "@/lib/oauth-client";

/**
 * Which workspace an AI agent may use: its access is for that workspace
 * alone. Choosing makes it the active one, which Better Auth records on the
 * consent and in the agent's tokens, then the authorization carries on.
 */
function Workspaces() {
  const workspaces = useWorkspaces();
  const choose = useMutation({
    mutationFn: async (organizationId: string) => {
      await unwrap(authClient.organization.setActive({ organizationId }));
      return continueAfterLogin();
    },
    onSuccess: (url) => window.location.assign(url),
  });
  if (workspaces.error) return <FormError error={workspaces.error} />;
  if (!workspaces.data) return <Skeleton className="h-24 w-full" />;
  if (workspaces.data.length === 0) {
    return (
      <p className="text-sm">
        You don&apos;t have a workspace yet.{" "}
        <Link href="/onboarding" className="underline underline-offset-2">
          Create one
        </Link>
        , then start again from your AI tool.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <FormError error={choose.error} />
      {workspaces.data.map((workspace) => (
        <Button
          key={workspace.id}
          variant="outline"
          className="justify-start"
          disabled={choose.isPending}
          onClick={() => choose.mutate(workspace.id)}
        >
          {workspace.name}
        </Button>
      ))}
    </div>
  );
}

export default function OAuthWorkspacePage() {
  return (
    <Suspense>
      <AgentRequestPage
        title={(agent) => `Which workspace should ${agent.name} use?`}
      >
        {() => (
          <CardContent>
            <Workspaces />
          </CardContent>
        )}
      </AgentRequestPage>
    </Suspense>
  );
}
