"use client";

import type { Schemas } from "@dop/api-client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { methodLabels } from "./labels";
import { usePayoutCompanies, useSharePayoutDetails } from "./portal-queries";

function CompanyRow({ company }: { company: Schemas["PayoutCompany"] }) {
  const share = useSharePayoutDetails();
  const { imported } = company;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 text-sm first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{company.companyName}</p>
        <p className="break-words text-muted-foreground">
          {imported
            ? `Pays you by ${methodLabels[imported.method]} at ${imported.email}, from its old affiliate platform.`
            : "Can't pay you until you share your details."}
        </p>
      </div>
      <Button
        size="sm"
        aria-label={`Share with ${company.companyName}`}
        disabled={share.isPending}
        onClick={() => share.mutate(company)}
      >
        Share
      </Button>
    </li>
  );
}

/**
 * Companies that added the affiliate themselves (an import, or their app)
 * and so can't see where they want to be paid until they say yes. Hidden
 * when there are none.
 */
export function SharePayoutDetailsCard() {
  const { data } = usePayoutCompanies();
  const waiting = data?.filter((company) => !company.shared) ?? [];
  if (waiting.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Share your payout details</h2>
        </CardTitle>
        <CardDescription>
          These companies added you, so they can't see your details yet. Only
          share with companies you know.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {waiting.map((company) => (
            <CompanyRow key={company.workspaceId} company={company} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
