"use client";

import Link from "next/link";
import { StatusPage } from "@/components/status-page";
import { Button } from "@/components/ui/button";

/** Catches errors thrown while rendering any page below the root layout. */
export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <StatusPage
      title="Something went wrong"
      description={
        <>
          This page hit an unexpected error. Try again, and if it keeps
          happening, contact support
          {error.digest ? ` with reference ${error.digest}` : ""}.
        </>
      }
    >
      <Button onClick={() => retry()}>Try again</Button>
      <Button variant="outline" nativeButton={false} render={<Link href="/" />}>
        Go home
      </Button>
    </StatusPage>
  );
}
