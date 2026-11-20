"use client";

import Link from "next/link";
import { Suspense } from "react";
import { AccountSettings } from "@/components/account/account-settings";
import { Brand } from "@/components/brand";
import { PageSkeleton, RequireSession } from "@/components/require-session";
import { Button } from "@/components/ui/button";

/** Account settings outside any workspace: affiliates, and email-change links. */
export default function AccountSettingsPage() {
  return (
    <RequireSession>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6 md:p-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Brand />
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/" />}
          >
            Back to workspace
          </Button>
        </div>
        <Suspense fallback={<PageSkeleton />}>
          <AccountSettings />
        </Suspense>
      </div>
    </RequireSession>
  );
}
