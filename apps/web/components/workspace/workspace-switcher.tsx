"use client";

import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { planLabel } from "@/components/billing/plan-line";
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
import { SELF_HOSTED } from "@/lib/self-hosted";
import {
  useWorkspaceCreation,
  useWorkspaces,
  type WorkspaceList,
} from "./queries";

/** Each workspace's site from the last visit, so icons show before the API answers. */
const ICONS_KEY = "dop:workspace-icons";
/** Icons this browser has loaded fine before: shown at once, no initial first. */
const LOADED_KEY = "dop:workspace-icons-loaded";

type Icons = Record<string, string | null>;

function readStored(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be off (private windows); icons then wait for the API.
  }
}

function storedIcons(): Icons | undefined {
  const stored = readStored(ICONS_KEY);
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(stored).filter(
      ([, host]) => host === null || typeof host === "string",
    ),
  );
}

function loadedIcons(): string[] {
  const stored = readStored(LOADED_KEY);
  return Array.isArray(stored)
    ? stored.filter((src): src is string => typeof src === "string")
    : [];
}

/** Remembers whether an icon loaded fine; keeps the most recent few. */
function rememberLoaded(src: string, ok: boolean) {
  const others = loadedIcons().filter((other) => other !== src);
  writeStored(LOADED_KEY, ok ? [src, ...others].slice(0, 50) : others);
}

function Initial({ name }: { name: string }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-foreground font-semibold text-background text-sm">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The site's favicon, through app/workspace-icon. */
function faviconFor(host: string | null | undefined): string | null {
  return host ? `/workspace-icon?domain=${encodeURIComponent(host)}` : null;
}

/**
 * Every workspace's site in one call, seeded from the last visit so the
 * icons are there at once. Quiet on failure: the initials stay.
 */
function useWorkspaceIcons(workspaces: WorkspaceList): Icons {
  const query = useQuery({
    queryKey: ["workspace-icons"],
    queryFn: async ({ signal }) =>
      (await dataOrThrow(api.GET("/v1/me/workspace-icons", { signal }))).icons,
    initialData: storedIcons,
    // The stored copy is only a head start: always ask the API too.
    initialDataUpdatedAt: 0,
    retry: false,
    staleTime: 10 * 60_000,
  });
  const { data, isFetching, isFetchedAfterMount, refetch } = query;

  useEffect(() => {
    if (isFetchedAfterMount && data) writeStored(ICONS_KEY, data);
  }, [data, isFetchedAfterMount]);

  // A workspace made since the last answer: ask once more for its site.
  const ids = workspaces.map((workspace) => workspace.id).join(" ");
  const askedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!data || !isFetchedAfterMount || isFetching) return;
    if (askedFor.current === ids) return;
    if (ids.split(" ").some((id) => id && !(id in data))) {
      askedFor.current = ids;
      void refetch();
    }
  }, [data, ids, isFetching, isFetchedAfterMount, refetch]);

  return data ?? {};
}

/** The workspace's logo, else its website's favicon; null for the initial. */
function iconFor(workspace: WorkspaceList[number], icons: Icons) {
  return workspace.logo || faviconFor(icons[workspace.id]);
}

/** Loads every workspace's icon while the menu is still closed. */
function usePreloadedIcons(sources: (string | null)[]) {
  const key = sources.filter(Boolean).join(" ");
  useEffect(() => {
    for (const src of key.split(" ")) {
      if (src) new Image().src = src;
    }
  }, [key]);
}

/**
 * Shows the initial until the icon loads, unless it loaded fine here
 * before. A site without a favicon comes back blank, and a tiny one would
 * look blurry, so those keep the initial.
 */
function Favicon({ src, name }: { src: string; name: string }) {
  const [state, setState] = useState<"loading" | "ok" | "failed">(() =>
    loadedIcons().includes(src) ? "ok" : "loading",
  );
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
        onLoad={(event) => {
          const ok = event.currentTarget.naturalWidth > 16;
          rememberLoaded(src, ok);
          setState(ok ? "ok" : "failed");
        }}
        onError={() => {
          rememberLoaded(src, false);
          setState("failed");
        }}
      />
    </span>
  );
}

/** The workspace's logo, else its website's favicon, else its initial. */
function WorkspaceIcon({
  workspace,
  icons,
}: {
  workspace: WorkspaceList[number];
  icons: Icons;
}) {
  const src = iconFor(workspace, icons);
  if (!src) return <Initial name={workspace.name} />;
  return <Favicon key={src} src={src} name={workspace.name} />;
}

export function WorkspaceSwitcher({ workspaceId }: { workspaceId: string }) {
  const { data: workspaces = [] } = useWorkspaces();
  const icons = useWorkspaceIcons(workspaces);
  usePreloadedIcons(workspaces.map((workspace) => iconFor(workspace, icons)));
  const current = workspaces.find((w) => w.id === workspaceId);
  const name = current?.name ?? "Workspace";
  const plan = planLabel(useBilling(workspaceId).data);
  // Shown unless the API says no: only some self-hosted installs refuse.
  const canCreate = useWorkspaceCreation().data?.allowed ?? true;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            {current ? (
              <WorkspaceIcon workspace={current} icons={icons} />
            ) : (
              <Initial name={name} />
            )}
            <span className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">{name}</span>
              {!SELF_HOSTED && (
                <span className="truncate text-muted-foreground text-xs">
                  {plan}
                </span>
              )}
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
                  <WorkspaceIcon workspace={workspace} icons={icons} />
                  {workspace.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            {canCreate && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/onboarding" />}>
                  <PlusIcon />
                  Create workspace
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
