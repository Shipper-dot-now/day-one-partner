"use client";

import { useMutation } from "@tanstack/react-query";
import { Suspense } from "react";
import { FormError } from "@/components/form/form-parts";
import {
  type AgentRequest,
  AgentRequestPage,
} from "@/components/oauth/agent-request";
import { Button } from "@/components/ui/button";
import { CardContent, CardFooter } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { answerConsent } from "@/lib/oauth-client";

/** Asks once per agent and workspace; Better Auth remembers the answer. */
function Consent({ agent }: { agent: AgentRequest }) {
  const workspace = authClient.useActiveOrganization();
  const answer = useMutation({
    mutationFn: answerConsent,
    onSuccess: (url) => window.location.assign(url),
  });
  return (
    <>
      <CardContent className="space-y-3 text-sm">
        <p>
          {agent.name} will act as you in{" "}
          <strong>{workspace.data?.name ?? "this workspace"}</strong>, with your
          role, and nowhere else. It can read your setup and programs, and
          import a program from another platform when you approve it.
        </p>
        <p className="text-muted-foreground">
          It never sees your Stripe or source platform keys. Disconnect it any
          time from your AI tool.
        </p>
        <FormError error={answer.error} />
      </CardContent>
      <CardFooter className="gap-2">
        <Button onClick={() => answer.mutate(true)} disabled={answer.isPending}>
          Allow
        </Button>
        <Button
          variant="outline"
          onClick={() => answer.mutate(false)}
          disabled={answer.isPending}
        >
          Deny
        </Button>
      </CardFooter>
    </>
  );
}

export default function OAuthConsentPage() {
  return (
    <Suspense>
      <AgentRequestPage title={(agent) => `Connect ${agent.name}?`}>
        {(agent) => <Consent agent={agent} />}
      </AgentRequestPage>
    </Suspense>
  );
}
