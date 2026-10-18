"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { EmailForm } from "@/components/account/email-form";
import { PasswordForm } from "@/components/account/password-form";
import { ProfileForm } from "@/components/account/profile-form";
import { Brand } from "@/components/brand";
import { FormError } from "@/components/form/form-parts";
import { PageHeader } from "@/components/page-header";
import { PageSkeleton, RequireSession } from "@/components/require-session";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

function AccountSettings() {
  const params = useSearchParams();
  const { data: session } = authClient.useSession();
  if (!session) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6 md:p-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Brand />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/" />}
        >
          Back to workspace
        </Button>
      </div>
      <PageHeader
        title="Account settings"
        description="Manage your name, sign-in email and password."
      />
      {params.has("error") && (
        <FormError error="This email verification link is invalid or has expired. Your email has not changed. Submit your new address below to request another link." />
      )}
      <ProfileForm name={session.user.name} />
      <EmailForm email={session.user.email} />
      <PasswordForm userId={session.user.id} />
    </div>
  );
}

export default function AccountSettingsPage() {
  return (
    <RequireSession>
      <Suspense fallback={<PageSkeleton />}>
        <AccountSettings />
      </Suspense>
    </RequireSession>
  );
}
