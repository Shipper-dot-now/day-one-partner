"use client";

import { PageHeader } from "@/components/page-header";
import { authClient } from "@/lib/auth-client";
import { EmailForm } from "./email-form";
import { PasswordForm } from "./password-form";
import { ProfileForm } from "./profile-form";

/**
 * Your name, sign-in email and password. Shown inside a workspace's sidebar
 * when opened from one, and on its own at /settings/account for affiliates
 * without a workspace.
 */
export function AccountSettings() {
  const { data: session } = authClient.useSession();
  if (!session) return null;
  return (
    <>
      <PageHeader
        title="Account settings"
        description="Update your name and password, and view your sign-in email."
      />
      <ProfileForm name={session.user.name} />
      <EmailForm email={session.user.email} />
      <PasswordForm userId={session.user.id} />
    </>
  );
}
