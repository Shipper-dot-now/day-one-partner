"use client";

import { Brand } from "@/components/brand";
import { WelcomePanel } from "@/components/onboarding/welcome-panel";
import { WorkspaceCard } from "@/components/onboarding/workspace-card";
import { RequireSession } from "@/components/require-session";

export default function OnboardingPage() {
  return (
    <RequireSession>
      <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
        <Brand />
        <div className="grid w-full max-w-4xl items-center gap-10 md:grid-cols-2">
          <WelcomePanel />
          <WorkspaceCard />
        </div>
      </div>
    </RequireSession>
  );
}
