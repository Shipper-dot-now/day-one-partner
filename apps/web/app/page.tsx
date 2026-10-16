"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageSkeleton, RequireSession } from "@/components/require-session";
import { useWorkspaces } from "@/components/workspace/queries";

/** Sends signed-in users to their first workspace, or to create one. */
function Redirect() {
  const router = useRouter();
  const { data: workspaces } = useWorkspaces();

  useEffect(() => {
    if (!workspaces) return;
    const [first] = workspaces;
    router.replace(first ? `/workspaces/${first.id}` : "/onboarding");
  }, [workspaces, router]);

  return <PageSkeleton />;
}

export default function HomePage() {
  return (
    <RequireSession>
      <Redirect />
    </RequireSession>
  );
}
