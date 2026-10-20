"use client";

import { ApiError, type Schemas } from "@dop/api-client";
import { useEffect, useRef, useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { Skeleton } from "@/components/ui/skeleton";
import { describeCommission } from "@/lib/commission";
import { formatMoney } from "@/lib/money";
import { takeToken, useEmbedMembership, useEmbedPass } from "./embed-queries";

type Membership = Schemas["Membership"];

/** What went wrong, in words a company's customer understands. */
function problem(error: Error | null, hasToken: boolean): string | null {
  if (!hasToken) {
    return "Open this page from inside the app to see your referral link.";
  }
  if (!error) return null;
  if (error instanceof ApiError && error.status === 401) {
    return "This page has expired. Reload it to see your referral link.";
  }
  if (error instanceof ApiError && error.status === 404) {
    return "Refer-a-friend isn't set up here yet.";
  }
  return "Something went wrong. Reload the page to try again.";
}

/** "$96.00 earned · $40.00 pending" across currencies, or null before any. */
function earnings(totals: Membership["earnings"]): string | null {
  const parts = totals.flatMap(({ currency, due, pending, held }) => {
    const waiting = (BigInt(pending) + BigInt(held)).toString();
    return [
      due !== "0" ? `${formatMoney({ amount: due, currency })} earned` : null,
      waiting !== "0"
        ? `${formatMoney({ amount: waiting, currency })} pending`
        : null,
    ].filter((part) => part !== null);
  });
  return parts.length > 0 ? parts.join(" · ") : null;
}

function Referral({ membership }: { membership: Membership }) {
  const { program, status, links } = membership;
  const earned = earnings(membership.earnings);
  return (
    <div className="flex flex-col gap-6">
      <header className="space-y-1">
        <h1 className="font-semibold text-xl tracking-tight">
          Refer a friend to {program.companyName}
        </h1>
        <p className="text-muted-foreground text-sm">
          Share your link. You earn{" "}
          {describeCommission(program.commission).toLowerCase()} from every
          friend who pays.
        </p>
      </header>
      {status !== "approved" && (
        <p className="text-muted-foreground text-sm">
          Your referral link isn't available right now.
        </p>
      )}
      {links.map((link) => (
        <CodeBlock key={link.code} code={link.url} />
      ))}
      {earned && (
        <p className="font-semibold tabular-nums tracking-tight">{earned}</p>
      )}
    </div>
  );
}

/** The refer-a-friend page a company frames inside its own app. */
export function EmbedView({ slug }: { slug: string }) {
  // The token lives in the address only until the first effect reads it.
  // Kept in a ref: React runs effects twice in development, and the second
  // run would find the address already cleaned.
  const taken = useRef<string | null | undefined>(undefined);
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (taken.current === undefined) taken.current = takeToken();
    setToken(taken.current);
  }, []);

  const pass = useEmbedPass(slug, token ?? null);
  const membership = useEmbedMembership(pass.data?.pass);
  if (token === undefined) return <Skeleton className="h-48 w-full" />;

  const message = problem(pass.error ?? membership.error, token !== null);
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-2xl flex-col gap-6 p-6">
      {message && <p className="text-muted-foreground">{message}</p>}
      {!message && !membership.data && <Skeleton className="h-48 w-full" />}
      {membership.data && <Referral membership={membership.data} />}
      <footer className="mt-auto text-muted-foreground text-xs">
        Powered by Day One Partner
      </footer>
    </main>
  );
}
