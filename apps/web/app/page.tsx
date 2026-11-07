"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useMemberships } from "@/components/program/queries";
import { QueryReadError } from "@/components/query-read-error";
import { PageSkeleton, RequireSession } from "@/components/require-session";
import { useWorkspaces } from "@/components/workspace/queries";
import { lastWorkspace, pickWorkspace } from "@/lib/last-workspace";

/**
 * Sends signed-in users to the workspace they last opened here (else their
 * first); affiliates without one
 * to their programs; everyone else to create a workspace.
 */
function Redirect() {
  const router = useRouter();
  const { data: workspaces, isError, refetch } = useWorkspaces();
  const memberships = useMemberships();
  // A failed memberships request mustn't strand people here: treat it as none.
  const joined = memberships.isPending ? null : (memberships.data?.length ?? 0);

  useEffect(() => {
    if (!workspaces || joined === null) return;
    const workspace = pickWorkspace(workspaces, lastWorkspace());
    if (workspace) router.replace(`/workspaces/${workspace.id}`);
    else router.replace(joined > 0 ? "/portal" : "/onboarding");
  }, [workspaces, joined, router]);

  if (isError) {
    return (
      <div className="mx-auto w-full max-w-3xl p-8">
        <QueryReadError
          subject="your workspaces"
          retry={() => void refetch()}
          hint="Try again in a moment."
        />
      </div>
    );
  }
  return <PageSkeleton />;
}

export default function HomePage() {
  return (
    <RequireSession>
      <Redirect />
    </RequireSession>
  );
}
