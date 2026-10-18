"use client";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { MemberRoleForm } from "./member-role-form";
import type { WorkspaceMember } from "./queries";
import { RemoveMember } from "./remove-member";

export function TeamMember({
  workspaceId,
  member,
  viewer,
  ownerCount,
}: {
  workspaceId: string;
  member: WorkspaceMember;
  viewer: WorkspaceMember | undefined;
  ownerCount: number;
}) {
  const isSelf = member.id === viewer?.id;
  const isOwner = viewer?.role === "owner";
  const lastOwner = member.role === "owner" && ownerCount === 1;
  const canManage =
    (isOwner || viewer?.role === "admin") &&
    (member.role !== "owner" || isOwner) &&
    !lastOwner;
  return (
    <li className="flex flex-wrap items-center gap-3 py-4">
      <Avatar className="size-9">
        <AvatarFallback>
          {member.user.name.slice(0, 1).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-sm">
          {member.user.name}
          {isSelf && " (you)"}
        </p>
        <p className="truncate text-muted-foreground text-sm">
          {member.user.email}
        </p>
      </div>
      <Badge variant="secondary" className="capitalize">
        {member.role}
      </Badge>
      {canManage && (
        <div className="flex w-full flex-wrap items-end gap-3 sm:pl-12">
          <MemberRoleForm
            key={member.role}
            workspaceId={workspaceId}
            member={member}
            isOwner={isOwner}
          />
          {!isSelf && (
            <RemoveMember workspaceId={workspaceId} member={member} />
          )}
        </div>
      )}
    </li>
  );
}
