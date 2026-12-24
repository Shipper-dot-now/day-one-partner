import type { Schemas } from "@dop/api-client";
import type { ReactNode } from "react";
import { AffiliateFiles } from "@/components/files/affiliate-files";
import { PromoterPosts } from "@/components/promo/promoter-posts";
import { MembershipStats } from "@/components/stats/membership-stats";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  describeCommission,
  describeTiers,
  tierProgress,
} from "@/lib/commission";
import { formatMoney } from "@/lib/money";
import { LinkBuilder } from "./link-builder";
import { ShareLink } from "./share-link";

type Membership = Schemas["Membership"];

const statusText: Record<Membership["status"], string> = {
  pending: "Your application is being reviewed.",
  approved: "Share your link below to start earning.",
  rejected: "This program didn't accept your application.",
  suspended: "This program has paused your account.",
};

/**
 * "$96.00 due · $40.00 pending · $200.00 paid" across currencies, or null
 * before any.
 */
function earningsLine(earnings: Membership["earnings"]): string | null {
  const parts = earnings.flatMap(({ currency, due, pending, held, paid }) => {
    const waiting = (BigInt(pending) + BigInt(held)).toString();
    return [
      due !== "0" ? `${formatMoney({ amount: due, currency })} due` : null,
      waiting !== "0"
        ? `${formatMoney({ amount: waiting, currency })} pending`
        : null,
      paid !== "0" ? `${formatMoney({ amount: paid, currency })} paid` : null,
    ].filter((part) => part !== null);
  });
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** The program's performance tiers and how far the affiliate has got. */
function tiersLine(membership: Membership): string | null {
  const tiers = membership.program.commissionTiers;
  if (!tiers) return null;
  const progress =
    membership.status === "approved" && membership.payingCustomers !== null
      ? ` ${tierProgress(tiers, membership.payingCustomers)}.`
      : "";
  return `${describeTiers(tiers)}.${progress}`;
}

/**
 * One program an affiliate belongs to: what they earn and their links.
 * `stats` replaces the signed-in stats panel, for a company's own portal.
 */
export function MembershipCard({
  membership,
  stats,
}: {
  membership: Membership;
  stats?: ReactNode;
}) {
  const { program, status, links } = membership;
  const earned = earningsLine(membership.earnings);
  const tiers = tiersLine(membership);
  const [firstLink, ...otherLinks] = links;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {program.companyName}
          <Badge variant={status === "approved" ? "default" : "secondary"}>
            {status === "approved" ? "Active" : status}
          </Badge>
        </CardTitle>
        <CardDescription>
          You earn {describeCommission(program.commission).toLowerCase()}.{" "}
          {statusText[status]}
          {tiers && <span className="mt-1 block">{tiers}</span>}
        </CardDescription>
      </CardHeader>
      {earned && (
        <CardContent>
          <p className="font-semibold text-lg tabular-nums tracking-tight">
            {earned}
          </p>
          <p className="text-muted-foreground text-xs">
            Pending earnings become due once the company&apos;s refund window
            has passed.
          </p>
        </CardContent>
      )}
      {firstLink && (
        <CardContent className="space-y-4">
          {links.map((link) => (
            <ShareLink
              key={link.code}
              url={link.url}
              fileName={link.code}
              qrShown
            />
          ))}
          <LinkBuilder
            websiteUrl={program.websiteUrl}
            codes={[firstLink.code, ...otherLinks.map((link) => link.code)]}
          />
          <PromoterPosts posts={membership.posts} link={firstLink.url} />
          <AffiliateFiles
            files={membership.files}
            link={firstLink.url}
            companyName={program.companyName}
          />
        </CardContent>
      )}
      {status === "approved" && (
        <CardContent className="border-t pt-4">
          {stats ?? <MembershipStats affiliateId={membership.id} />}
        </CardContent>
      )}
    </Card>
  );
}
