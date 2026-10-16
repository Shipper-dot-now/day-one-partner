import type { Metadata } from "next";
import Link from "next/link";
import { StatusPage } from "@/components/status-page";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <StatusPage
      title="We couldn't find that page"
      description="The link may be mistyped, or the page may have moved."
    >
      <Button nativeButton={false} render={<Link href="/" />}>
        Back to your workspace
      </Button>
    </StatusPage>
  );
}
