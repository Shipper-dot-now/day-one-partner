import type { Schemas } from "@dop/api-client";
import { CodeBlock } from "@/components/code-block";
import { MembershipStats } from "@/components/stats/membership-stats";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { describeCommission } from "@/lib/commission";

type Membership = Schemas["Membership"];

const statusText: Record<Membership["status"], string> = {
  pending: "Your application is being reviewed.",
  approved: "Share your link below to start earning.",
  rejected: "This program didn't accept your application.",
  suspended: "This program has paused your account.",
};

/** One program an affiliate belongs to: what they earn and their links. */
export function MembershipCard({ membership }: { membership: Membership }) {
  const { program, status, links } = membership;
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
        </CardDescription>
      </CardHeader>
      {links.length > 0 && (
        <CardContent className="space-y-3">
          {links.map((link) => (
            <CodeBlock key={link.code} code={link.url} />
          ))}
        </CardContent>
      )}
      {status === "approved" && (
        <CardContent className="border-t pt-4">
          <MembershipStats affiliateId={membership.id} />
        </CardContent>
      )}
    </Card>
  );
}
