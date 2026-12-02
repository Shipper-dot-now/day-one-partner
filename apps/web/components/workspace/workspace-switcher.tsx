"use client";

import { dataOrThrow } from "@dop/api-client";
import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useBilling } from "@/components/billing/queries";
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
import { api } from "@/lib/api";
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

/** The site's favicon, through app/workspace-icon; null for a bad address. */
function faviconFor(website: string | undefined): string | null {
  if (!website || !URL.canParse(website)) return null;
  const { hostname } = new URL(website);
  return `/workspace-icon?domain=${encodeURIComponent(hostname)}`;
}

/**
 * The first program's website. Its own query, quiet on failure, so the
 * switcher never touches the program pages' loading or error states.
 */
function websiteQuery(workspaceId: string) {
  return queryOptions({
    queryKey: ["workspace-website", workspaceId],
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/programs", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).programs[0]?.websiteUrl ?? null,
    retry: false,
    staleTime: 10 * 60_000,
  });
}

function useWorkspaceWebsite(workspaceId: string) {
  return useQuery(websiteQuery(workspaceId)).data;
}

/**
 * Looks up every workspace's website and loads its icon while the menu is
 * still closed, so the icons are there the moment it opens.
 */
function usePreloadedIcons(workspaces: WorkspaceList) {
  const websites = useQueries({
    queries: workspaces.map((workspace) => websiteQuery(workspace.id)),
  });
  const sources = workspaces.map(
    (workspace, index) =>
      workspace.logo || faviconFor(websites[index]?.data ?? undefined),
  );
  const key = sources.join(" ");
  useEffect(() => {
    for (const src of key.split(" ")) {
      if (src) new Image().src = src;
    }
  }, [key]);
}

/**
 * Shows the initial until the icon loads. A site without a favicon comes
 * back blank, and a tiny one would look blurry, so those keep the initial.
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
            ? "size-8 rounded-md object-contain"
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
  const website = useWorkspaceWebsite(workspace.id) ?? undefined;
  const src = workspace.logo || faviconFor(website);
  if (!src) return <Initial name={workspace.name} />;
  return <Favicon key={src} src={src} name={workspace.name} />;
}

export function WorkspaceSwitcher({ workspaceId }: { workspaceId: string }) {
  const { data: workspaces = [] } = useWorkspaces();
  usePreloadedIcons(workspaces);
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
