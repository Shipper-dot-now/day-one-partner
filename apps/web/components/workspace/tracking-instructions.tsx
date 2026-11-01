"use client";

import { ZapIcon } from "lucide-react";
import { CodeBlock } from "@/components/code-block";
import { usePrograms } from "@/components/program/queries";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AiSetup } from "./ai-setup";
import { DiscountCodeTracking } from "./discount-code-tracking";
import { TestSale } from "./test-sale";
import { useTrackingSnippet } from "./tracking-snippet";

/** The server checkout code, with the referred-customer discount if set. */
function customCheckout(couponId: string | null) {
  const discount = couponId
    ? `\n  // Referred customers get your program's discount.\n  ...(referral && { discounts: [{ coupon: "${couponId}" }] }),`
    : "";
  return `// In the browser: read who referred this visitor.
window.DayOnePartner.ready((referral) => {
  // Send \`referral\` along with your "create checkout" request.
});

// On your server, when creating the Stripe Checkout Session:
await stripe.checkout.sessions.create({
  // ...your existing options
  ...(referral && { client_reference_id: referral }),
  ...(referral && { metadata: { dop_referral: referral } }),${discount}
});`;
}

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
  snippet,
  couponId,
}: {
  snippet: string;
  couponId: string | null;
}) {
  return (
    <div className="flex flex-col gap-6">
      <AiSetup snippet={snippet} />
      <Step number={1} title="Add the script to every page">
        <CardDescription>
          Paste this into the <code>&lt;head&gt;</code> of your marketing site
          and your app. Visitors who arrive through an affiliate link (
          <code>?ref=</code> or <code>?via=</code>) are remembered for as long
          as your program&apos;s cookie setting, across your subdomains.
        </CardDescription>
        <CodeBlock code={snippet} />
      </Step>
      <Step number={2} title="Pass the referral to Stripe">
        <Alert>
          <ZapIcon />
          <AlertTitle>
            Using Stripe Payment Links, Pricing Tables or Buy Buttons?
          </AlertTitle>
          <AlertDescription>
            You&apos;re done. The script adds the referral to them
            automatically.
          </AlertDescription>
        </Alert>
        <CardDescription>
          Building your own checkout? Include the referral when you create the
          Checkout Session:
        </CardDescription>
        <CodeBlock code={customCheckout(couponId)} />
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
  const couponId =
    programs.data?.find((program) => program.customerCouponId)
      ?.customerCouponId ?? null;
  return (
    <div className="flex flex-col gap-6">
      <Tabs defaultValue="links">
        <TabsList>
          <TabsTrigger value="links">Links and script</TabsTrigger>
          <TabsTrigger value="codes">Discount codes</TabsTrigger>
        </TabsList>
        <TabsContent value="links" className="pt-4">
          <ScriptSteps snippet={snippet} couponId={couponId} />
        </TabsContent>
        <TabsContent value="codes" className="pt-4">
          <DiscountCodeTracking workspaceId={workspaceId} />
        </TabsContent>
      </Tabs>
      <TestSale workspaceId={workspaceId} />
    </div>
  );
}
