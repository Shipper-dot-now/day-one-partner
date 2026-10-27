"use client";

import Link from "next/link";
import { Brand } from "@/components/brand";
import { RequireSession } from "@/components/require-session";
import { StaffBilling } from "@/components/staff/staff-billing";
import { Button } from "@/components/ui/button";

/** Billing terms on their own; from a workspace they open in its sidebar. */
export default function StaffBillingPage() {
  return (
    <RequireSession>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6 md:p-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Brand />
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/" />}
          >
            Back to workspace
          </Button>
        </div>
        <StaffBilling />
      </div>
    </RequireSession>
  );
}
