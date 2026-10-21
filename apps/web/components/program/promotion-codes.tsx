"use client";

import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { QueryReadError } from "@/components/query-read-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PromotionCodeForm } from "./promotion-code-form";
import {
  assignmentError,
  type PromotionScope,
  useDisablePromotionCode,
  usePromotionCodes,
} from "./promotion-code-queries";

function CodeList({
  scope,
  canManage,
  approved,
}: {
  scope: PromotionScope;
  canManage: boolean;
  approved: boolean;
}) {
  const codes = usePromotionCodes(scope);
  const disable = useDisablePromotionCode(scope);
  if (codes.isPending) return <Skeleton className="h-20 w-full" />;
  if (codes.isError)
    return (
      <QueryReadError
        subject="discount codes"
        retry={() => {
          void codes.refetch();
        }}
      />
    );
  return (
    <section
      aria-label="Discount code assignments"
      className="space-y-4 rounded-md border p-4"
    >
      <p className="text-muted-foreground text-sm">
        Customers can use these Stripe codes without clicking a referral link.
        Existing customer attribution stays in place; a valid referral link
        takes priority when both arrive together.
      </p>
      <p className="text-muted-foreground text-sm">
        Each code belongs to one affiliate permanently. Disabling stops new
        referrals; existing customers can still earn renewal commissions under
        your program terms.
      </p>
      {codes.data.length === 0 && (
        <p className="text-sm">No discount codes assigned.</p>
      )}
      <ul className="space-y-3">
        {codes.data.map((code) => (
          <li key={code.id} className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm">{code.code}</span>
            <Badge variant="secondary">{code.livemode ? "Live" : "Test"}</Badge>
            <span className="text-muted-foreground text-xs">
              {code.disabledAt ? "Disabled" : "Assigned"}
            </span>
            {canManage && !code.disabledAt && (
              <Button
                size="sm"
                variant="outline"
                disabled={disable.isPending}
                onClick={() => disable.mutate(code.id)}
              >
                Disable {code.code}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <FormError error={assignmentError(disable.error)} />
      {canManage && approved && <PromotionCodeForm scope={scope} />}
    </section>
  );
}

export function PromotionCodes({
  scope,
  canManage,
  approved,
}: {
  scope: PromotionScope;
  canManage: boolean;
  approved: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="basis-full space-y-3">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide discount codes" : "Discount codes"}
      </Button>
      {open && (
        <CodeList scope={scope} canManage={canManage} approved={approved} />
      )}
    </div>
  );
}
