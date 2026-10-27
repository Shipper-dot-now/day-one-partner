"use client";

import { useParams } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { BillingGate } from "@/components/billing/billing-lock";
import { RequireSession } from "@/components/require-session";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/workspace/app-sidebar";
import { useWorkspace } from "@/components/workspace/queries";

function TopBar({ workspaceId }: { workspaceId: string }) {
  const { data: workspace } = useWorkspace(workspaceId);
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-2 h-4" />
      <span className="truncate font-medium text-sm">{workspace?.name}</span>
    </header>
  );
}

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();

  return (
    <RequireSession>
      <SidebarProvider>
        <AppSidebar workspaceId={workspaceId} />
        <SidebarInset>
          <TopBar workspaceId={workspaceId} />
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 p-6 md:p-10">
            <Suspense>
              <BillingGate workspaceId={workspaceId}>{children}</BillingGate>
            </Suspense>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </RequireSession>
  );
}
