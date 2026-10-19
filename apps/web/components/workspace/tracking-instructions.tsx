"use client";

import { ZapIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const customCheckout = `// In the browser: read who referred this visitor.
window.DayOnePartner.ready((referral) => {
  // Send \`referral\` along with your "create checkout" request.
});

// On your server, when creating the Stripe Checkout Session:
await stripe.checkout.sessions.create({
  // ...your existing options
  ...(referral && { client_reference_id: referral }),
  ...(referral && { metadata: { dop_referral: referral } }),
});`;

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

export function TrackingInstructions({ workspaceId }: { workspaceId: string }) {
  // The script is served through this app's origin; known only in the browser.
  const [origin, setOrigin] = useState("https://app.dayonepartner.com");
  useEffect(() => setOrigin(window.location.origin), []);
  const snippet = `<script src="${origin}/t.js" data-key="${workspaceId}" defer></script>`;

  return (
    <div className="flex flex-col gap-6">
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
        <CodeBlock code={customCheckout} />
      </Step>
    </div>
  );
}
