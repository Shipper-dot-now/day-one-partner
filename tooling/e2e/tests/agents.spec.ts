import { type APIRequestContext, expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

/** One MCP call, as an agent makes it, through the dashboard's origin. */
function callTool(request: APIRequestContext, key: string, name: string) {
  return request.post("/v1/mcp", {
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json, text/event-stream",
    },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: {} },
    },
  });
}

test("an owner connects an AI agent with an API key, then revokes it", async ({
  page,
  playwright,
}) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Agent Co",
  });

  await page.getByRole("link", { name: "AI agents" }).click();
  await expect(page).toHaveURL(`/workspaces/${workspaceId}/agents`);
  await page.getByLabel("Key name").fill("Claude Code");
  await page.getByRole("button", { name: "Create API key" }).click();
  await expect(
    page.getByText("Copy it now: you won't see it again"),
  ).toBeVisible();
  const key = await page
    .getByText(/^dop_api_[A-Za-z0-9_-]{43}$/)
    .first()
    .textContent();
  if (!key) throw new Error("No API key shown");
  await page.getByRole("tab", { name: "Claude Code" }).click();
  await expect(
    page.getByText(
      `claude mcp add --transport http day-one-partner http://localhost:3200/v1/mcp --header "Authorization: Bearer ${key}"`,
    ),
  ).toBeVisible();
  await expect(page.getByText("never used")).toBeVisible();

  // The agent has no browser session: only the key.
  const agent = await playwright.request.newContext({
    baseURL: new URL(page.url()).origin,
  });
  const status = await callTool(agent, key, "get_setup_status");
  expect(status.status()).toBe(200);
  const body: { result: { content: { text: string }[] } } = await status.json();
  expect(JSON.parse(body.result.content[0]?.text ?? "")).toMatchObject({
    workspaceId,
    tracker: { dataKey: workspaceId },
  });

  await page.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("button", { name: "Revoke key" }).click();
  await expect(page.getByText("No API keys yet.")).toBeVisible();
  expect((await callTool(agent, key, "get_setup_status")).status()).toBe(401);
  await agent.dispose();
});
