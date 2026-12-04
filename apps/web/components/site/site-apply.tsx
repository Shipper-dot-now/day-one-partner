"use client";

import Link from "next/link";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useHostname } from "./queries";
import { useSitePass } from "./site-session";
import { SiteSignIn } from "./site-sign-in";

type Sent = { email: string; name: string };

/**
 * Applying from a program's page on the company's own domain: a name and
 * email, then the code emailed to them. They land on their portal here.
 */
export function SiteApply({ slug }: { slug: string }) {
  const hostname = useHostname();
  if (!hostname) return <Skeleton className="h-40 w-full" />;
  return <Apply hostname={hostname} slug={slug} />;
}

function Apply({ hostname, slug }: { hostname: string; slug: string }) {
  const { save } = useSitePass(hostname);
  const [sent, setSent] = useState<Sent | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <SiteSignIn
        hostname={hostname}
        slug={slug}
        sent={sent}
        onSent={setSent}
        onSignedIn={(pass) => {
          save(pass);
          // A full load, so the portal starts fresh with the company's
          // title and icon in place of the app's defaults.
          window.location.assign("/dashboard");
        }}
      />
      {!sent && (
        <p className="text-muted-foreground text-sm">
          Already an affiliate?{" "}
          <Link href="/dashboard" className="underline underline-offset-4">
            Sign in
          </Link>
        </p>
      )}
    </div>
  );
}
