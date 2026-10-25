"use client";

import type { Schemas } from "@dop/api-client";
import {
  CheckIcon,
  CopyIcon,
  MailIcon,
  MessageCircleIcon,
  SendIcon,
  Share2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { QrCode } from "@/components/program/qr-code";
import { Button } from "@/components/ui/button";
import { describeCommission } from "@/lib/commission";
import { formatMoney } from "@/lib/money";

type Membership = Schemas["Membership"];
type Reward = Membership["program"]["commission"]["reward"];

/** "20%" or "$10.00": the number that sells the program, big. */
function headline(reward: Reward): string {
  if (reward.type === "percentage") return `${reward.basisPoints / 100}%`;
  return formatMoney(reward.amount);
}

/** What the customer earns, front and centre. */
export function ReferralHero({
  program,
  earned,
}: {
  program: Membership["program"];
  earned: string | null;
}) {
  return (
    <header className="space-y-3">
      <p className="font-medium text-primary text-sm">Refer a friend</p>
      <h1 className="font-semibold text-2xl tracking-tight sm:text-3xl">
        Earn{" "}
        <span className="text-primary">
          {program.commission.initialReward
            ? `${program.commission.initialReward.basisPoints / 100}% initially`
            : headline(program.commission.reward)}
        </span>{" "}
        for every friend who joins {program.companyName}
      </h1>
      <p className="text-muted-foreground">
        Share your link. When a friend pays, you earn{" "}
        {describeCommission(program.commission).toLowerCase()}.
      </p>
      {earned && (
        <p className="inline-flex rounded-full bg-primary/10 px-3 py-1 font-medium text-primary text-sm tabular-nums">
          {earned}
        </p>
      )}
    </header>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast.error("Couldn't copy. Select the link and copy it yourself.");
    }
  }
  return (
    <Button onClick={() => void copy()} className="shrink-0">
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? "Copied" : "Copy link"}
    </Button>
  );
}

/** Ready-made share intents; each opens the app or site in a new tab. */
function shareTargets(url: string, company: string) {
  const text = `I use ${company} and think you'd like it. Try it here:`;
  const q = encodeURIComponent;
  return [
    {
      label: "WhatsApp",
      icon: MessageCircleIcon,
      href: `https://wa.me/?text=${q(`${text} ${url}`)}`,
    },
    {
      label: "X",
      icon: SendIcon,
      href: `https://x.com/intent/post?text=${q(text)}&url=${q(url)}`,
    },
    {
      label: "LinkedIn",
      icon: Share2Icon,
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${q(url)}`,
    },
    {
      label: "Email",
      icon: MailIcon,
      href: `mailto:?subject=${q(`Try ${company}`)}&body=${q(`${text} ${url}`)}`,
    },
  ];
}

/** The customer's link: copy it, share it in one click, or scan it. */
export function LinkCard({
  link,
  company,
}: {
  link: { code: string; url: string };
  company: string;
}) {
  return (
    <section className="grid gap-6 rounded-xl border bg-card p-5 sm:grid-cols-[1fr_auto] sm:p-6">
      <div className="min-w-0 space-y-4">
        <h2 className="font-medium">Your link</h2>
        <div className="flex flex-col gap-2 sm:flex-row">
          <code className="flex min-w-0 flex-1 items-center truncate rounded-lg border bg-muted/50 px-3 py-2 font-mono text-sm">
            {link.url}
          </code>
          <CopyButton text={link.url} />
        </div>
        <div className="flex flex-wrap gap-2">
          {shareTargets(link.url, company).map(
            ({ label, icon: Icon, href }) => (
              <Button
                key={label}
                size="sm"
                variant="outline"
                render={
                  <a href={href} target="_blank" rel="noopener noreferrer" />
                }
              >
                <Icon />
                {label}
              </Button>
            ),
          )}
        </div>
      </div>
      <div className="flex justify-center sm:border-l sm:pl-6">
        <QrCode url={link.url} fileName={link.code} compact />
      </div>
    </section>
  );
}
