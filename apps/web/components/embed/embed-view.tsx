"use client";

import { ApiError, type Schemas } from "@dop/api-client";
import { GiftIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LinkBuilder } from "@/components/program/link-builder";
import { usePublicProgram } from "@/components/program/queries";
import { PromoterPosts } from "@/components/promo/promoter-posts";
import { BrandColors } from "@/components/site/company-brand";
import { EmbedStats } from "@/components/stats/membership-stats";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/money";
import { takeToken, useEmbedMembership, useEmbedPass } from "./embed-queries";
import { LinkCard, ReferralHero } from "./embed-referral";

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

const NO_BRAND = { logoUrl: null, color: null, textColor: null };

/** A calm, centred note for every state that isn't the page itself. */
function Notice({ children }: { children: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-center">
      <GiftIcon className="size-6 text-muted-foreground" />
      <p className="text-muted-foreground">{children}</p>
    </div>
  );
}

function Referral({
  membership,
  pass,
}: {
  membership: Membership;
  pass: string;
}) {
  const { program, links } = membership;
  const [firstLink, ...otherLinks] = links;
  return (
    <div className="flex flex-col gap-8">
      <ReferralHero program={program} earned={earnings(membership.earnings)} />
      {firstLink ? (
        <>
          <LinkCard link={firstLink} company={program.companyName} />
          <section className="space-y-6">
            <h2 className="font-medium">Share more</h2>
            <LinkBuilder
              websiteUrl={program.websiteUrl}
              codes={[firstLink.code, ...otherLinks.map((link) => link.code)]}
            />
            <PromoterPosts posts={membership.posts} link={firstLink.url} />
          </section>
          <section className="border-t pt-8">
            <EmbedStats pass={pass} />
          </section>
        </>
      ) : (
        <Notice>Your referral link isn't available right now.</Notice>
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
  const message =
    token === undefined
      ? null
      : problem(pass.error ?? membership.error, token !== null);
  const ready = membership.data && pass.data;
  // The company's colour, as on its sign-up page; ours until it loads.
  const brand = usePublicProgram(slug).data?.brand;

  return (
    <BrandColors brand={brand ?? NO_BRAND}>
      <main className="mx-auto flex min-h-svh w-full max-w-2xl flex-col gap-8 px-4 py-8 sm:px-6">
        {message && <Notice>{message}</Notice>}
        {!message && !ready && <Skeleton className="h-72 w-full rounded-xl" />}
        {!message && membership.data && pass.data && (
          <Referral membership={membership.data} pass={pass.data.pass} />
        )}
        <footer className="mt-auto pt-4 text-center text-muted-foreground text-xs">
          Referrals by Day One Partner
        </footer>
      </main>
    </BrandColors>
  );
}
