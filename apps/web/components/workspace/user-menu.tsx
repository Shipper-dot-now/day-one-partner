"use client";

import {
  ChevronsUpDownIcon,
  LogOutIcon,
  MegaphoneIcon,
  ReceiptIcon,
  UserRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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
import { authClient } from "@/lib/auth-client";
import { signOut } from "@/lib/sign-out";
import { useMemberships } from "../program/queries";
import { useIsStaff } from "../staff/queries";
import { ThemeMenu } from "./theme-menu";

const initials = (name: string) =>
  name
    .split(" ")
    .map((part) => part.slice(0, 1))
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** The signed-in user's menu, at the foot of a workspace's sidebar. */
export function UserMenu({ workspaceId }: { workspaceId: string }) {
  const { data: session } = authClient.useSession();
  const staff = useIsStaff();
  // Someone who runs a workspace and also promotes others' products.
  const promotes = (useMemberships().data?.length ?? 0) > 0;
  if (!session) return null;
  const { name, email } = session.user;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Avatar className="size-8 rounded-lg">
              <AvatarFallback className="rounded-lg">
                {initials(name)}
              </AvatarFallback>
            </Avatar>
            <span className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">{name}</span>
              <span className="truncate text-muted-foreground text-xs">
                {email}
              </span>
            </span>
            <ChevronsUpDownIcon className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="truncate">
                {email}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                render={<Link href={`/workspaces/${workspaceId}/account`} />}
              >
                <UserRoundIcon />
                Account settings
              </DropdownMenuItem>
              {promotes && (
                <DropdownMenuItem render={<Link href="/portal" />}>
                  <MegaphoneIcon />
                  Your affiliate portal
                </DropdownMenuItem>
              )}
              {staff && (
                <DropdownMenuItem
                  render={
                    <Link href={`/workspaces/${workspaceId}/staff/billing`} />
                  }
                >
                  <ReceiptIcon />
                  Billing terms
                </DropdownMenuItem>
              )}
              <ThemeMenu />
              <DropdownMenuItem onClick={() => void signOut()}>
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
