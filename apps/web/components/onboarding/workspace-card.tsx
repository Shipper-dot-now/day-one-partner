"use client";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useWorkspaceCreation } from "@/components/workspace/queries";
import { SELF_HOSTED } from "@/lib/self-hosted";
import { CreateWorkspaceForm } from "./create-workspace-form";

function Title({ children }: { children: string }) {
  return (
    <CardTitle>
      <h2 className="font-semibold text-xl tracking-tight">{children}</h2>
    </CardTitle>
  );
}

/**
 * The form for a new workspace, or why this person can't make one here (a
 * self-hosted install may allow only its first workspace). If the check
 * itself fails, the form shows: creating is checked again by the API.
 */
export function WorkspaceCard() {
  const creation = useWorkspaceCreation();
  const reason = creation.data?.reason;

  if (reason) {
    return (
      <Card className="w-full">
        <CardHeader>
          <Title>You need an invitation</Title>
          <CardDescription>{reason}</CardDescription>
        </CardHeader>
        <CardContent className="text-muted-foreground text-sm">
          Once you're invited, open the link in the email while signed in to
          this account.
        </CardContent>
      </Card>
    );
  }
  return (
    <Card className="w-full" aria-busy={creation.isPending}>
      <CardHeader>
        <Title>Create your workspace</Title>
        <CardDescription>
          {SELF_HOSTED
            ? "Three questions, then a short checklist. You can skip any step and come back to it."
            : "Three questions, then your card. You pay nothing until you pass $10k MRR."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!creation.isPending && <CreateWorkspaceForm />}
      </CardContent>
    </Card>
  );
}
