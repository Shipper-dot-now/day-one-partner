"use client";

import { ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useBilling } from "@/components/billing/queries";
import { usePrograms } from "@/components/program/queries";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useWorkspaces, type WorkspaceList } from "./queries";

/** Subscription states we're paid in; anything else is the free plan. */
const PAYING = new Set(["active", "past_due", "trialing"]);

function Initial({ name }: { name: string }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-foreground font-semibold text-background text-sm">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The site's favicon, via Google's favicon service; null for a bad address. */
function faviconFor(website: string | undefined): string | null {
  if (!website || !URL.canParse(website)) return null;
  const { hostname } = new URL(website);
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`;
}

/**
 * Shows the initial until the icon loads. Google answers an unknown site
 * with a 16px globe, so anything that small keeps the initial.
 */
function Favicon({ src, name }: { src: string; name: string }) {
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  if (state === "failed") return <Initial name={name} />;
  return (
    <span className="relative flex size-8 shrink-0">
      {state === "loading" && <Initial name={name} />}
      {/* biome-ignore lint/performance/noImgElement: a remote favicon, nothing to optimise */}
      <img
        src={src}
        alt=""
        className={
          state === "ok"
            ? "size-8 rounded-md border bg-white object-contain p-1"
            : "absolute size-0 opacity-0"
        }
        onLoad={(event) =>
          setState(event.currentTarget.naturalWidth > 16 ? "ok" : "failed")
        }
        onError={() => setState("failed")}
      />
    </span>
  );
}

/** The workspace's logo, else its website's favicon, else its initial. */
function WorkspaceIcon({ workspace }: { workspace: WorkspaceList[number] }) {
  const website = usePrograms(workspace.id).data?.[0]?.websiteUrl;
  const src = workspace.logo || faviconFor(website);
  if (!src) return <Initial name={workspace.name} />;
  return <Favicon key={src} src={src} name={workspace.name} />;
}

export function WorkspaceSwitcher({ workspaceId }: { workspaceId: string }) {
  const { data: workspaces = [] } = useWorkspaces();
  const current = workspaces.find((w) => w.id === workspaceId);
  const name = current?.name ?? "Workspace";
  const status = useBilling(workspaceId).data?.subscription?.status;
  const plan = status && PAYING.has(status) ? "Paid plan" : "Free plan";

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            {current ? (
              <WorkspaceIcon workspace={current} />
            ) : (
              <Initial name={name} />
            )}
            <span className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">{name}</span>
              <span className="truncate text-muted-foreground text-xs">
                {plan}
              </span>
            </span>
            <ChevronsUpDownIcon className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              {workspaces.map((workspace) => (
                <DropdownMenuItem
                  key={workspace.id}
                  render={<Link href={`/workspaces/${workspace.id}`} />}
                >
                  <WorkspaceIcon workspace={workspace} />
                  {workspace.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/onboarding" />}>
              <PlusIcon />
              Create workspace
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
