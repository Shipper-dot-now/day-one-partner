"use client";

import type { Schemas } from "@dop/api-client";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { AffiliateRate } from "./affiliate-rate";
import { CreditCustomer } from "./credit-customer";
import { PromotionCodes } from "./promotion-codes";

type Affiliate = Schemas["Affiliate"];
type Decision = "approve" | "reject" | "suspend";

const statusLabels: Record<Affiliate["status"], string> = {
  pending: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
  suspended: "Suspended",
};

/** The decisions that make sense for an affiliate's current status. */
const decisionsFor: Record<Affiliate["status"], Decision[]> = {
  pending: ["approve", "reject"],
  approved: ["suspend"],
  rejected: ["approve"],
  suspended: ["approve"],
};

const decisionLabels: Record<Decision, string> = {
  approve: "Approve",
  reject: "Reject",
  suspend: "Suspend",
};

export function AffiliateRow({
  affiliate,
  workspaceId,
  programId,
  canManage,
  busy,
  onDecide,
}: {
  affiliate: Affiliate;
  workspaceId: string;
  programId: string;
  canManage: boolean;
  busy: boolean;
  onDecide: (decision: Decision) => void;
}) {
  return (
    <li className="flex flex-wrap items-start gap-3 py-4">
      <Avatar className="size-9">
        <AvatarFallback>
          {affiliate.name.slice(0, 1).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-sm">{affiliate.name}</p>
        <p className="truncate text-muted-foreground text-sm">
          {affiliate.email}
          {affiliate.codes.length > 0 && (
            <span className="font-mono"> · {affiliate.codes.join(", ")}</span>
          )}
        </p>
        {affiliate.applicationNote && (
          <p className="text-sm">“{affiliate.applicationNote}”</p>
        )}
      </div>
      <Badge
        variant={affiliate.status === "approved" ? "default" : "secondary"}
      >
        {statusLabels[affiliate.status]}
      </Badge>
      {canManage && (
        <div className="flex gap-2">
          {decisionsFor[affiliate.status].map((decision) => (
            <Button
              key={decision}
              size="sm"
              variant={decision === "approve" ? "default" : "outline"}
              disabled={busy}
              onClick={() => onDecide(decision)}
            >
              {decisionLabels[decision]}
            </Button>
          ))}
        </div>
      )}
      <AffiliateRate
        scope={{ workspaceId, programId, affiliateId: affiliate.id }}
        rule={affiliate.commission}
        canManage={canManage}
      />
      <PromotionCodes
        scope={{ workspaceId, affiliateId: affiliate.id }}
        canManage={canManage}
        approved={affiliate.status === "approved"}
      />
      {canManage && affiliate.status === "approved" && (
        <CreditCustomer
          scope={{ workspaceId, affiliateId: affiliate.id }}
          name={affiliate.name}
        />
      )}
    </li>
  );
}
