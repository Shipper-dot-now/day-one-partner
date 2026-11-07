import type { Metadata } from "next";
import Link from "next/link";
import { ApiReference } from "@/components/docs/api-reference";

export const metadata: Metadata = {
  title: "API reference",
  description:
    "The Day One Partner REST API: programs, affiliates, commissions, payouts, webhooks and exports.",
};

/** The public API reference: no sign-in needed. */
export default function ApiDocsPage() {
  return (
    <main className="min-h-screen bg-background">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b px-4 py-4 sm:px-6">
        <div className="space-y-1">
          <h1 className="font-semibold text-xl tracking-tight">
            Day One Partner API reference
          </h1>
          <p className="text-muted-foreground text-sm">
            Authenticate with an API key from the dashboard's AI agents page:{" "}
            <code>Authorization: Bearer dop_api_…</code>
          </p>
        </div>
        <Link className="text-sm underline underline-offset-4" href="/">
          Dashboard
        </Link>
      </header>
      <ApiReference />
    </main>
  );
}
