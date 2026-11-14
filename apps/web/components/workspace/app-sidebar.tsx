"use client";

import {
  BanknoteIcon,
  BotIcon,
  ChartColumnIcon,
  CodeIcon,
  CreditCardIcon,
  GiftIcon,
  HandCoinsIcon,
  HouseIcon,
  type LucideIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  UsersRoundIcon,
  WalletIcon,
  WebhookIcon,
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
import { FinishSetup } from "./finish-setup";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

type NavItem = { title: string; path: string; icon: LucideIcon };

const setup: NavItem[] = [
  { title: "Overview", path: "", icon: HouseIcon },
  { title: "Payments", path: "/settings/stripe", icon: CreditCardIcon },
  { title: "Import", path: "/migrations", icon: UsersRoundIcon },
  { title: "Tracking", path: "/tracking", icon: CodeIcon },
  { title: "AI agents", path: "/agents", icon: BotIcon },
  { title: "Webhooks", path: "/settings/webhooks", icon: WebhookIcon },
  { title: "Team", path: "/team", icon: UsersIcon },
  { title: "Billing", path: "/settings/billing", icon: WalletIcon },
  { title: "Settings", path: "/settings", icon: SettingsIcon },
];

const program: NavItem[] = [
  { title: "Stats", path: "/stats", icon: ChartColumnIcon },
  { title: "Affiliates", path: "/affiliates", icon: UsersRoundIcon },
  { title: "Commissions", path: "/commissions", icon: HandCoinsIcon },
  { title: "Refer-a-friend", path: "/refer-a-friend", icon: GiftIcon },
  { title: "Payouts", path: "/payouts", icon: BanknoteIcon },
  { title: "Settings", path: "/program", icon: SlidersHorizontalIcon },
];

function NavLinks({ items, base }: { items: NavItem[]; base: string }) {
  const pathname = usePathname();
  return items.map((item) => (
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
  ));
}

export function AppSidebar({ workspaceId }: { workspaceId: string }) {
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
            <NavLinks items={setup} base={base} />
          </SidebarMenu>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Program</SidebarGroupLabel>
          <SidebarMenu>
            <NavLinks items={program} base={base} />
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <FinishSetup workspaceId={workspaceId} />
        <UserMenu workspaceId={workspaceId} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
