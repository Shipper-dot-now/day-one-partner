"use client";

import { CodeBlock } from "@/components/code-block";
import { usePrograms } from "@/components/program/queries";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AiSetup } from "./ai-setup";
import { CheckoutReferral } from "./checkout-referral";
import { DiscountCodeTracking } from "./discount-code-tracking";
import { TestSale } from "./test-sale";
import { useTrackingSnippet } from "./tracking-snippet";

const signupCall = `// Right after someone creates an account:
window.DayOnePartner.signup(user.email);`;

function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          <span className="flex size-6 items-center justify-center rounded-full bg-primary font-medium text-primary-foreground text-xs">
            {number}
          </span>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function ScriptSteps({
  workspaceId,
  snippet,
  couponIds,
}: {
  workspaceId: string;
  snippet: string;
  couponIds: string[];
}) {
  return (
    <div className="flex flex-col gap-6">
      <AiSetup workspaceId={workspaceId} snippet={snippet} />
      <Step number={1} title="Add the script to every page">
        <CardDescription>
          Paste this into the <code>&lt;head&gt;</code> of your marketing site
          and your app. Visitors who arrive through an affiliate link (
          <code>?ref=</code> or <code>?via=</code>) are remembered for as long
          as your program&apos;s cookie setting, across your subdomains.
        </CardDescription>
        <CodeBlock code={snippet} />
      </Step>
      <Step number={2} title="Pass the referral to your checkout">
        <CheckoutReferral workspaceId={workspaceId} couponIds={couponIds} />
      </Step>
      <Step number={3} title="Record sign-ups (recommended)">
        <CardDescription>
          If people create an account before they pay, call this when they sign
          up. A later payment under that email is credited to the affiliate,
          even from another device or browser. Only a hash of the email is
          stored.
        </CardDescription>
        <CodeBlock code={signupCall} />
      </Step>
    </div>
  );
}

/**
 * Two ways to track: links plus the script, which an AI tool or developer
 * can install, or discount codes, which need no code at all. Then a test
 * sale to see it work end to end.
 */
export function TrackingInstructions({ workspaceId }: { workspaceId: string }) {
  const snippet = useTrackingSnippet(workspaceId);
  const programs = usePrograms(workspaceId);
  const couponIds = [
    ...new Set(
      programs.data?.flatMap((program) =>
        program.customerCouponId ? [program.customerCouponId] : [],
      ),
    ),
  ];
  return (
    <div className="flex flex-col gap-6">
      <Tabs defaultValue="links">
        <TabsList>
          <TabsTrigger value="links">Links and script</TabsTrigger>
          <TabsTrigger value="codes">Discount codes</TabsTrigger>
        </TabsList>
        <TabsContent value="links" className="pt-4">
          <ScriptSteps
            workspaceId={workspaceId}
            snippet={snippet}
            couponIds={couponIds}
          />
        </TabsContent>
        <TabsContent value="codes" className="pt-4">
          <DiscountCodeTracking workspaceId={workspaceId} />
        </TabsContent>
      </Tabs>
      <TestSale workspaceId={workspaceId} />
    </div>
  );
}
