"use client";

import { Brand } from "@/components/brand";
import { CreateWorkspaceForm } from "@/components/onboarding/create-workspace-form";
import { WelcomePanel } from "@/components/onboarding/welcome-panel";
import { RequireSession } from "@/components/require-session";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function OnboardingPage() {
  return (
    <RequireSession>
      <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
        <Brand />
        <div className="grid w-full max-w-4xl items-center gap-10 md:grid-cols-2">
          <WelcomePanel />
          <Card className="w-full">
            <CardHeader>
              <CardTitle>
                <h2 className="font-semibold text-xl tracking-tight">
                  Create your workspace
                </h2>
              </CardTitle>
              <CardDescription>
                Three questions, then a short checklist. You can skip any step
                and come back to it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CreateWorkspaceForm />
            </CardContent>
          </Card>
        </div>
      </div>
    </RequireSession>
  );
}
