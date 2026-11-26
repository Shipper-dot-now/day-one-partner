import { TicketPercentIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/**
 * Tracking with no code changes: each affiliate gets a Stripe promotion code
 * of their own, and a sale that uses it earns them the commission. It works
 * for podcasts, videos and anywhere a link can't be clicked.
 */
export function DiscountCodeTracking({ workspaceId }: { workspaceId: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TicketPercentIcon className="size-5 text-muted-foreground" />
          Track with discount codes
        </CardTitle>
        <CardDescription>
          No script and no code changes. Give each affiliate their own Stripe
          promotion code, and every sale that uses it is credited to them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>Connect Stripe.</li>
          <li>
            In Stripe, create a promotion code for each affiliate, such as
            SARAH20.
          </li>
          <li>
            On Affiliates, open the affiliate and add the code&apos;s ID (it
            starts with <code>promo_</code>).
          </li>
        </ol>
        <p className="text-muted-foreground text-sm">
          You can use codes and links together. When a customer has both, the
          link wins.
        </p>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={`/workspaces/${workspaceId}/affiliates`} />}
        >
          Assign codes on Affiliates
        </Button>
      </CardContent>
    </Card>
  );
}
