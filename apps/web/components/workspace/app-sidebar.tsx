"use client";

import {
  BanknoteIcon,
  CodeIcon,
  CreditCardIcon,
  HandCoinsIcon,
  HouseIcon,
  type LucideIcon,
  SettingsIcon,
  UsersIcon,
  UsersRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

type NavItem = { title: string; path: string; icon: LucideIcon };

const setup: NavItem[] = [
  { title: "Overview", path: "", icon: HouseIcon },
  { title: "Stripe", path: "/settings/stripe", icon: CreditCardIcon },
  { title: "Tracking", path: "/tracking", icon: CodeIcon },
  { title: "Team", path: "/team", icon: UsersIcon },
  { title: "Settings", path: "/settings", icon: SettingsIcon },
];

// The next phase, shown so the roadmap is visible from day one.
const upcoming: NavItem[] = [
  { title: "Affiliates", path: "", icon: UsersRoundIcon },
  { title: "Commissions", path: "", icon: HandCoinsIcon },
  { title: "Payouts", path: "", icon: BanknoteIcon },
];

export function AppSidebar({ workspaceId }: { workspaceId: string }) {
  const pathname = usePathname();
  const base = `/workspaces/${workspaceId}`;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <WorkspaceSwitcher workspaceId={workspaceId} />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Set up</SidebarGroupLabel>
          <SidebarMenu>
            {setup.map((item) => (
              <SidebarMenuItem key={item.title}>
                <SidebarMenuButton
                  tooltip={item.title}
                  isActive={pathname === `${base}${item.path}`}
                  className="data-active:shadow-xs data-active:ring-1 data-active:ring-foreground/8 data-active:[&_svg]:text-primary"
                  render={<Link href={`${base}${item.path}`} />}
                >
                  <item.icon />
                  <span>{item.title}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Program</SidebarGroupLabel>
          <SidebarMenu>
            {upcoming.map((item) => (
              <SidebarMenuItem key={item.title}>
                <SidebarMenuButton
                  tooltip={`${item.title} (coming soon)`}
                  disabled
                >
                  <item.icon />
                  <span>{item.title}</span>
                  <span className="ml-auto text-muted-foreground text-xs">
                    soon
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
