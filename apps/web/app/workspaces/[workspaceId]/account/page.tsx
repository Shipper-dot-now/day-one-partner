"use client";

import { Suspense } from "react";
import { AccountSettings } from "@/components/account/account-settings";
import { PageSkeleton } from "@/components/require-session";

/** Account settings inside the workspace's sidebar. */
export default function WorkspaceAccountPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AccountSettings />
    </Suspense>
  );
}
