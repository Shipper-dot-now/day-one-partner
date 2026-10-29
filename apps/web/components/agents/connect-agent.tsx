"use client";

import { useEffect, useState } from "react";
import { CodeBlock } from "@/components/code-block";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AgentIcon } from "@/components/workspace/agent-icon";
import { KEY_PLACEHOLDER, mcpClients, mcpUrl } from "@/lib/mcp-config";

/** How to add the MCP server to each agent; the key is filled in if new. */
export function ConnectAgent({ apiKey }: { apiKey: string | null }) {
  const [origin, setOrigin] = useState("https://app.dayonepartner.com");
  useEffect(() => setOrigin(window.location.origin), []);
  const clients = mcpClients({
    url: mcpUrl(origin),
    ...(apiKey ? { key: apiKey } : {}),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Connect your agent</h2>
        </CardTitle>
        <CardDescription>
          Claude.ai and ChatGPT just need the address. For coding tools,{" "}
          {apiKey
            ? "your new key is already filled in below."
            : `create a key above and put it in place of ${KEY_PLACEHOLDER}.`}{" "}
          Keep keys out of chats and out of files you commit.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="claude-ai">
          <TabsList>
            {clients.map((client) => (
              <TabsTrigger key={client.id} value={client.id}>
                <AgentIcon
                  id={client.id.startsWith("claude") ? "claude" : client.id}
                />
                {client.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {clients.map((client) => (
            <TabsContent
              key={client.id}
              value={client.id}
              className="space-y-3 pt-4"
            >
              <p className="text-sm text-muted-foreground">{client.where}</p>
              <CodeBlock code={client.snippet} />
            </TabsContent>
          ))}
        </Tabs>
      </CardContent>
    </Card>
  );
}
