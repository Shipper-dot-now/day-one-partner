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
import { BrandColors, CompanyMark } from "./company-brand";
import { useSite } from "./queries";
import { SiteApply } from "./site-apply";

type Site = Schemas["Site"];

/**
 * The company's logo (or name) and colour in place of ours, and a small
 * credit below. `wide` lays out a full page, such as the portal.
 */
export function SiteFrame({
  site,
  wide = false,
  children,
}: {
  site: Site;
  wide?: boolean;
  children: ReactNode;
}) {
  useEffect(() => {
    document.title = `${site.companyName} affiliate program`;
  }, [site.companyName]);
  // The company's logo in the browser tab, in place of ours.
  useEffect(() => {
    if (!site.brand.logoUrl) return;
    for (const icon of document.querySelectorAll<HTMLLinkElement>(
      'link[rel="icon"], link[rel="apple-touch-icon"]',
    )) {
      icon.href = site.brand.logoUrl;
      icon.removeAttribute("type");
    }
  }, [site.brand.logoUrl]);
  return (
    <BrandColors
      brand={site.brand}
      className={
        wide
          ? "mx-auto flex min-h-svh w-full max-w-3xl flex-col items-start gap-8 p-6 md:p-10"
          : "flex min-h-svh flex-col items-center justify-center gap-8 p-6"
      }
    >
      <CompanyMark name={site.companyName} brand={site.brand} />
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
    </BrandColors>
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
export function WithSite({
  children,
}: {
  children: (site: Site) => ReactNode;
}) {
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
        <SiteApply slug={slug} />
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
