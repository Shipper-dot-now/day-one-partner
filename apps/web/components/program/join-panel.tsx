"use client";

import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { QueryReadError } from "@/components/query-read-error";
import { BrandColors, CompanyMark } from "@/components/site/company-brand";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { describeCommission } from "@/lib/commission";
import { MembershipCard } from "./membership-card";
import { programKeys, useMemberships, usePublicProgram } from "./queries";

const Application = z.object({
  note: z.string().max(1000, "Keep it under 1,000 characters."),
});

function ApplyForm({ slug }: { slug: string }) {
  const queryClient = useQueryClient();
  const apply = useMutation({
    mutationFn: ({ note }: z.infer<typeof Application>) =>
      dataOrThrow(
        api.POST("/v1/programs/{slug}/applications", {
          params: { path: { slug } },
          body: note.trim() ? { note: note.trim() } : {},
        }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: programKeys.memberships }),
  });
  const form = useAppForm({
    defaultValues: { note: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: Application },
    onSubmit: ({ value }) => submitWith(apply, value),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <FormError error={apply.error} />
        <form.AppField name="note">
          {(field) => (
            <field.TextField
              label="How will you promote it? (optional)"
              placeholder="My newsletter, YouTube channel, clients…"
            />
          )}
        </form.AppField>
        <form.SubmitButton size="lg" pendingLabel="Applying…">
          Apply to join
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}

function SignedOut({ slug }: { slug: string }) {
  const next = encodeURIComponent(`/join/${slug}`);
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      <Button
        size="lg"
        nativeButton={false}
        render={<Link href={`/sign-up?next=${next}`} />}
      >
        Create an account to apply
      </Button>
      <Button
        size="lg"
        variant="outline"
        nativeButton={false}
        render={<Link href={`/sign-in?next=${next}`} />}
      >
        I have an account
      </Button>
    </div>
  );
}

function SignedIn({ slug }: { slug: string }) {
  const { data: memberships, isError, refetch } = useMemberships();
  if (isError)
    return (
      <QueryReadError
        subject="your programs"
        retry={() => void refetch()}
        hint="Try again in a moment."
      />
    );
  if (!memberships) return <Skeleton className="h-24 w-full" />;
  const mine = memberships.find((m) => m.program.slug === slug);
  if (!mine) return <ApplyForm slug={slug} />;
  return (
    <div className="flex flex-col gap-4">
      <MembershipCard membership={mine} />
      <Link
        href="/portal"
        className="text-sm underline-offset-4 hover:underline"
      >
        See all your programs
      </Link>
    </div>
  );
}

/** The offer: who the program is for and what it pays. */
export function Pitch({ program }: { program: Schemas["PublicProgram"] }) {
  return (
    <CardHeader>
      <CardTitle>
        <h1 className="font-semibold text-2xl tracking-tight">
          Join the {program.companyName} affiliate program
        </h1>
      </CardTitle>
      <CardDescription>
        Refer customers to {new URL(program.websiteUrl).host} and earn{" "}
        {describeCommission(program.commission).toLowerCase()}.
        {program.approval === "manual" && " The team reviews each application."}
      </CardDescription>
    </CardHeader>
  );
}

/** The public sign-up page: the program's offer, then sign up or apply. */
export function JoinPanel({ slug }: { slug: string }) {
  const program = usePublicProgram(slug);
  const { data: session, isPending } = authClient.useSession();

  if (program.error instanceof ApiError && program.error.status === 404) {
    return (
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>
            <h1 className="font-semibold text-2xl tracking-tight">
              We couldn't find that program
            </h1>
          </CardTitle>
          <CardDescription>
            Check the link with the company that shared it.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  if (program.isError)
    return (
      <div className="w-full max-w-lg">
        <QueryReadError
          subject="this program"
          retry={() => void program.refetch()}
          hint="Try again in a moment."
        />
      </div>
    );
  if (!program.data || isPending)
    return <Skeleton className="h-72 w-full max-w-lg" />;
  const { brand, companyName } = program.data;
  return (
    <BrandColors brand={brand} className="w-full max-w-lg">
      <Card>
        {brand.logoUrl && (
          <div className="px-(--card-spacing)">
            <CompanyMark name={companyName} brand={brand} />
          </div>
        )}
        <Pitch program={program.data} />
        <CardContent>
          {session ? <SignedIn slug={slug} /> : <SignedOut slug={slug} />}
        </CardContent>
      </Card>
    </BrandColors>
  );
}
