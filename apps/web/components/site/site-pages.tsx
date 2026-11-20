"use client";

import { ApiError, type Schemas } from "@dop/api-client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { Pitch } from "@/components/program/join-panel";
import { usePublicProgram } from "@/components/program/queries";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useSite } from "./queries";

type Site = Schemas["Site"];

/** The company's name in place of our logo, and a small credit below. */
function SiteFrame({ site, children }: { site: Site; children: ReactNode }) {
  useEffect(() => {
    document.title = `${site.companyName} affiliate program`;
  }, [site.companyName]);
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
      <p className="font-semibold text-2xl tracking-tight">
        {site.companyName}
      </p>
      {children}
      <p className="text-muted-foreground text-xs">
        Affiliate program run with{" "}
        <a
          href={site.appUrl}
          className="underline-offset-4 hover:underline"
          rel="noopener"
        >
          Day One Partner
        </a>
      </p>
    </div>
  );
}

function Message({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>
            <h1 className="font-semibold text-2xl tracking-tight">{title}</h1>
          </CardTitle>
          <CardDescription>{hint}</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

const missing = (
  <Message
    title="We couldn't find that page"
    hint="Check the link with the company that shared it."
  />
);

/** Loads the company for this hostname, then renders its page. */
function WithSite({ children }: { children: (site: Site) => ReactNode }) {
  const site = useSite();
  if (site.isError) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <QueryReadError
          subject="this page"
          retry={() => void site.refetch()}
          hint="Try again in a moment."
        />
      </div>
    );
  }
  if (site.data === undefined) {
    return (
      <div className="flex min-h-svh items-center justify-center p-6">
        <Skeleton className="h-72 w-full max-w-lg" />
      </div>
    );
  }
  return site.data ? children(site.data) : missing;
}

/**
 * Affiliates sign up and sign in on the dashboard's address, never here: a
 * company's own domain holds no session (site-hosts.ts).
 */
function Apply({ site, slug }: { site: Site; slug: string }) {
  const next = encodeURIComponent(`/join/${slug}`);
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <Button
        size="lg"
        nativeButton={false}
        render={<a href={`${site.appUrl}/sign-up?next=${next}`} />}
      >
        Create an account to apply
      </Button>
      <Button
        size="lg"
        variant="outline"
        nativeButton={false}
        render={<a href={`${site.appUrl}/sign-in?next=${next}`} />}
      >
        I have an account
      </Button>
    </div>
  );
}

function Program({ site, slug }: { site: Site; slug: string }) {
  const program = usePublicProgram(slug);
  const gone =
    program.error instanceof ApiError && program.error.status === 404;
  // Another company's program is never shown under this company's name.
  if (gone || !site.programs.some((listed) => listed.slug === slug)) {
    return missing;
  }
  if (program.isError) {
    return (
      <div className="w-full max-w-lg">
        <QueryReadError
          subject="this program"
          retry={() => void program.refetch()}
          hint="Try again in a moment."
        />
      </div>
    );
  }
  if (!program.data) return <Skeleton className="h-72 w-full max-w-lg" />;
  return (
    <Card className="w-full max-w-lg">
      <Pitch program={program.data} />
      <CardContent>
        <Apply site={site} slug={slug} />
      </CardContent>
    </Card>
  );
}

/** A program's sign-up page on the company's own domain. */
export function SiteProgramPage({ slug }: { slug: string }) {
  return (
    <WithSite>
      {(site) => (
        <SiteFrame site={site}>
          <Program site={site} slug={slug} />
        </SiteFrame>
      )}
    </WithSite>
  );
}

function Programs({ site }: { site: Site }) {
  const router = useRouter();
  const [only, ...others] = site.programs;
  const single = only && others.length === 0 ? only.slug : null;
  useEffect(() => {
    if (single) router.replace(`/apply/${single}`);
  }, [single, router]);
  if (single) return <Skeleton className="h-72 w-full max-w-lg" />;
  return (
    <Card className="w-full max-w-lg">
      <CardHeader>
        <CardTitle>
          <h1 className="font-semibold text-2xl tracking-tight">
            {site.companyName} affiliate programs
          </h1>
        </CardTitle>
        <CardDescription>
          {site.programs.length > 0
            ? "Choose a program to see what it pays and apply."
            : "There's no program to join yet."}
        </CardDescription>
      </CardHeader>
      {site.programs.length > 0 && (
        <CardContent className="flex flex-col gap-2">
          {site.programs.map((program) => (
            <Button
              key={program.slug}
              variant="outline"
              size="lg"
              nativeButton={false}
              render={<Link href={`/apply/${program.slug}`} />}
            >
              {program.name}
            </Button>
          ))}
        </CardContent>
      )}
    </Card>
  );
}

/** The company's domain itself: its programs, or the only one's page. */
export function SiteHomePage() {
  return (
    <WithSite>
      {(site) => (
        <SiteFrame site={site}>
          <Programs site={site} />
        </SiteFrame>
      )}
    </WithSite>
  );
}
