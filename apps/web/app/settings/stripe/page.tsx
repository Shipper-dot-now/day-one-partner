import Link from "next/link";
import { StatusPage } from "@/components/status-page";
import { Button } from "@/components/ui/button";

/** Where Stripe's redirect lands when it can't be tied to a workspace. */
export default function StripeConnectExpiredPage() {
  return (
    <StatusPage
      title="That connection link has expired"
      description="Links to connect Stripe last 15 minutes. Head back to your workspace and start again."
    >
      <Button nativeButton={false} render={<Link href="/" />}>
        Back to your workspace
      </Button>
    </StatusPage>
  );
}
