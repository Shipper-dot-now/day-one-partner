"use client";

import {
  BanknoteIcon,
  BotIcon,
  ChartColumnIcon,
  ChartNoAxesCombinedIcon,
  CodeIcon,
  CreditCardIcon,
  DownloadIcon,
  GiftIcon,
  HandCoinsIcon,
  HouseIcon,
  type LucideIcon,
  MegaphoneIcon,
  MessageSquareIcon,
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

// Daily work first; what's set up once, and the account, below it.
const program: NavItem[] = [
  { title: "Overview", path: "", icon: HouseIcon },
  { title: "Stats", path: "/stats", icon: ChartColumnIcon },
  { title: "Reports", path: "/reports", icon: ChartNoAxesCombinedIcon },
  { title: "Affiliates", path: "/affiliates", icon: UsersRoundIcon },
  { title: "Commissions", path: "/commissions", icon: HandCoinsIcon },
  { title: "Payouts", path: "/payouts", icon: BanknoteIcon },
  { title: "Announcements", path: "/announcements", icon: MegaphoneIcon },
  { title: "Refer-a-friend", path: "/refer-a-friend", icon: GiftIcon },
  { title: "Program settings", path: "/program", icon: SlidersHorizontalIcon },
];

const connect: NavItem[] = [
  { title: "Payments", path: "/settings/stripe", icon: CreditCardIcon },
  { title: "Tracking", path: "/tracking", icon: CodeIcon },
  { title: "Import", path: "/migrations", icon: DownloadIcon },
  { title: "AI agents", path: "/agents", icon: BotIcon },
  { title: "Webhooks", path: "/settings/webhooks", icon: WebhookIcon },
  { title: "Slack", path: "/settings/slack", icon: MessageSquareIcon },
];

const workspace: NavItem[] = [
  { title: "Team", path: "/team", icon: UsersIcon },
  { title: "Billing", path: "/settings/billing", icon: WalletIcon },
  { title: "Workspace settings", path: "/settings", icon: SettingsIcon },
];

const groups = [
  { label: "Program", items: program },
  { label: "Connect", items: connect },
  { label: "Workspace", items: workspace },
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
        {groups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarMenu>
              <NavLinks items={group.items} base={base} />
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <FinishSetup workspaceId={workspaceId} />
        <UserMenu workspaceId={workspaceId} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
