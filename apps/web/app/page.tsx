"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useMemberships } from "@/components/program/queries";
import { PageSkeleton, RequireSession } from "@/components/require-session";
import { useWorkspaces } from "@/components/workspace/queries";

/**
 * Sends signed-in users to their first workspace; affiliates without one
 * to their programs; everyone else to create a workspace.
 */
function Redirect() {
  const router = useRouter();
  const { data: workspaces } = useWorkspaces();
  const memberships = useMemberships();
  // A failed memberships request mustn't strand people here: treat it as none.
  const joined = memberships.isPending ? null : (memberships.data?.length ?? 0);

  useEffect(() => {
    if (!workspaces || joined === null) return;
    const [first] = workspaces;
    if (first) router.replace(`/workspaces/${first.id}`);
    else router.replace(joined > 0 ? "/portal" : "/onboarding");
  }, [workspaces, joined, router]);

  return <PageSkeleton />;
}

export default function HomePage() {
  return (
    <RequireSession>
      <Redirect />
    </RequireSession>
  );
}
