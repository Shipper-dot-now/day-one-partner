import { createHash, randomBytes } from "node:crypto";
import {
  type APIRequestContext,
  type Browser,
  expect,
  test,
} from "@playwright/test";
import { PASSWORD, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

/** Where the agent wants people sent back; nothing needs to answer there. */
const CALLBACK = "http://127.0.0.1:6274/oauth/callback";

type AuthServer = {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
};

/** What an MCP client does first: find the authorization server, register. */
async function discoverAndRegister(request: APIRequestContext) {
  const challenge = await request.post("/v1/mcp", { data: {} });
  expect(challenge.status()).toBe(401);
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(
    challenge.headers()["www-authenticate"] ?? "",
  )?.[1];
  const resource = await (await request.get(metadataUrl ?? "")).json();
  const issuer = new URL(resource.authorization_servers[0]);
  const server: AuthServer = await (
    await request.get(
      `/.well-known/oauth-authorization-server${issuer.pathname}`,
    )
  ).json();
  const registered = await request.post(server.registration_endpoint, {
    data: {
      client_name: "Claude",
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  const { client_id }: { client_id: string } = await registered.json();
  return { server, clientId: client_id, resource: resource.resource as string };
}

/** The person, signed out in a browser of their own, signs in and allows. */
async function approve(
  browser: Browser,
  input: { authorizeUrl: string; email: string; workspace: string },
) {
  const context = await browser.newContext();
  const person = await context.newPage();
  await person.goto(input.authorizeUrl);
  await expect(person).toHaveURL(/\/sign-in\?/);
  await person.getByLabel("Work email").fill(input.email);
  await person.getByLabel("Password").fill(PASSWORD);
  await person.getByRole("button", { name: "Sign in" }).click();

  await expect(
    person.getByRole("heading", { name: "Which workspace should Claude use?" }),
  ).toBeVisible();
  await expect(person.getByText("127.0.0.1:6274")).toBeVisible();
  await person.getByRole("button", { name: input.workspace }).click();
  await expect(
    person.getByRole("heading", { name: "Connect Claude?" }),
  ).toBeVisible();
  const callback = person.waitForRequest((req) =>
    req.url().startsWith(CALLBACK),
  );
  await person.getByRole("button", { name: "Allow" }).click();
  const code = new URL((await callback).url()).searchParams.get("code");
  await context.close();
  return code ?? "";
}

test("Claude.ai-style connect: sign in, pick the workspace, allow", async ({
  page,
  browser,
  request,
}) => {
  const email = uniqueEmail("owner");
  const workspaceId = await signUpWithWorkspace(page, {
    email,
    company: "Connector Co",
  });
  const { server, clientId, resource } = await discoverAndRegister(request);

  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL(server.authorization_endpoint);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    scope: "openid offline_access",
    state: "state-1",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource,
  }).toString();
  const code = await approve(browser, {
    authorizeUrl: authorize.toString(),
    email,
    workspace: "Connector Co",
  });
  expect(code).not.toBe("");

  // The agent swaps the code for a token and uses the MCP server.
  const tokens = await (
    await request.post(server.token_endpoint, {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: CALLBACK,
        client_id: clientId,
        code_verifier: verifier,
        resource,
      },
    })
  ).json();
  const status = await request.post("/v1/mcp", {
    headers: {
      Authorization: `Bearer ${tokens.access_token}`,
      Accept: "application/json, text/event-stream",
    },
    data: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_setup_status", arguments: {} },
    },
  });
  expect(status.status()).toBe(200);
  const body: { result: { content: { text: string }[] } } = await status.json();
  expect(JSON.parse(body.result.content[0]?.text ?? "")).toMatchObject({
    workspaceId,
  });
});
