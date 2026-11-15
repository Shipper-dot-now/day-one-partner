"use client";

import { CopyIcon, SendIcon, SparklesIcon } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  agentLinks,
  developerMessage,
  trackingPrompt,
} from "@/lib/agent-prompt";
import { copyText } from "@/lib/copy-text";
import { AgentIcon } from "./agent-icon";
import { useConnectedProviders } from "./queries";

/**
 * Hands the install to someone else: an AI tool that opens with the
 * instructions typed in, any agent through "Copy prompt", or a developer.
 * The instructions hold only the public script tag.
 */
export function AiSetup({
  workspaceId,
  snippet,
}: {
  workspaceId: string;
  snippet: string;
}) {
  const provider = useConnectedProviders(workspaceId)?.[0];
  const prompt = trackingPrompt({ snippet, provider });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparklesIcon className="size-5 text-muted-foreground" />
          Set up with your AI
        </CardTitle>
        <CardDescription>
          Open your AI tool with the instructions ready, or copy them into
          Claude Code, Codex, Gemini CLI, Copilot or Windsurf. It adds the
          script and passes referrals to your checkout for you.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {agentLinks(prompt).map((link) => (
          <a
            key={link.id}
            href={link.href}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline" })}
          >
            <AgentIcon id={link.id} />
            {link.label}
          </a>
        ))}
        <Button
          variant="outline"
          onClick={() => void copyText(prompt, "Prompt copied")}
        >
          <CopyIcon />
          Copy prompt
        </Button>
        <Button
          variant="ghost"
          onClick={() =>
            void copyText(
              developerMessage({ snippet, provider }),
              "Copied. Paste it to your developer.",
            )
          }
        >
          <SendIcon />
          Send to my developer
        </Button>
      </CardContent>
    </Card>
  );
}
